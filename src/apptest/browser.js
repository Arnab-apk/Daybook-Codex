// Drives a browser that is already on this computer, over Chrome's own
// debugging protocol. The line to it is a pipe that only we hold, not a port
// that every program on the computer could use. The profile is new and empty,
// so the pages see none of your sign-ins, and it is thrown away afterwards.
import { accessSync, constants, existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { publicEnv } from '../crew/checks.js';
import { find, keepTrack, stopProgram } from '../harness/process.js';

const NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser'];
const MAC = ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser'];
const WINDOWS = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'BraveSoftware/Brave-Browser/Application/brave.exe'];
export const NO_BROWSER = 'No browser found that can be used for this. Install Chrome, Edge, Brave or Chromium, or name one with CREWDRAFT_BROWSER.';

/** The path of a browser, or null. */
export function findBrowser(env = process.env, platform = process.platform) {
  if (env.CREWDRAFT_BROWSER) return existsSync(env.CREWDRAFT_BROWSER) ? env.CREWDRAFT_BROWSER : null;
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
    return WINDOWS.flatMap((file) => roots.map((root) => path.join(root, file))).find((f) => existsSync(f)) ?? null;
  }
  if (platform === 'darwin') {
    const all = MAC.flatMap((name) => ['/Applications', path.join(env.HOME ?? '', 'Applications')].map((root) => `${root}/${name}.app/Contents/MacOS/${name}`));
    const hit = all.find((f) => {
      try {
        accessSync(f, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
    if (hit) return hit;
  }
  for (const name of NAMES) {
    const hit = find(name, env);
    if (hit) return hit.file;
  }
  return null;
}

const FLAGS = ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--disable-features=Translate,MediaRouter,OptimizationHints', '--hide-scrollbars', '--mute-audio', '--password-store=basic', '--use-mock-keychain', '--lang=en-US'];

export class Browser {
  /** Starts it, or throws with a reason a person can act on. */
  static async open({ file = findBrowser(), timeout = 30_000 } = {}) {
    if (!file) throw new Error(NO_BROWSER);
    const profile = await mkdtemp(path.join(tmpdir(), 'crewdraft-browser-'));
    const child = spawn(file, [...FLAGS, `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env: publicEnv(), windowsHide: true });
    keepTrack(child);
    const browser = new Browser(child, profile);
    try {
      await browser.send('Browser.getVersion', {}, null, timeout);
      await browser.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
      return browser;
    } catch (error) {
      const why = browser.err.trim().split('\n').filter((l) => !/dbus|DevTools|gcm|vaapi/i.test(l)).at(-1)?.slice(0, 200);
      await browser.close();
      throw new Error(`The browser did not start${why ? `: ${why}` : `: ${error.message}`}`);
    }
  }

  constructor(child, profile) {
    Object.assign(this, { child, profile, next: 1, waiting: new Map(), pages: new Map(), err: '', gone: false });
    const [, , stderr, to, from] = child.stdio;
    this.to = to;
    stderr.on('data', (d) => (this.err = (this.err + d).slice(-4000)));
    to.on('error', () => {});
    from.on('error', () => {});
    let buffer = [];
    from.on('data', (chunk) => {
      // Messages end with a zero byte, and can come in pieces.
      for (let end; (end = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(end + 1)) {
        const text = Buffer.concat([...buffer, chunk.subarray(0, end)]).toString('utf8');
        buffer = [];
        this.heard(JSON.parse(text));
      }
      if (chunk.length) buffer.push(chunk);
    });
    this.ended = new Promise((resolve) => {
      const end = (message) => {
        this.gone = true;
        for (const { reject } of this.waiting.values()) reject(new Error(message));
        this.waiting.clear();
        resolve();
      };
      child.on('error', (error) => end(error.message));
      child.on('close', () => end('The browser closed.'));
    });
  }

  heard({ id, method, params, result, error, sessionId }) {
    if (id === undefined) return this.pages.get(sessionId)?.heard(method, params);
    const job = this.waiting.get(id);
    this.waiting.delete(id);
    if (error) job?.reject(new Error(error.message));
    else job?.resolve(result);
  }

  send(method, params = {}, sessionId = null, timeout = 20_000) {
    if (this.gone) return Promise.reject(new Error('The browser closed.'));
    return new Promise((resolve, reject) => {
      const id = this.next++;
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error(`The page did not answer (${method}).`));
      }, timeout);
      const done = (act) => (value) => {
        clearTimeout(timer);
        act(value);
      };
      this.waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      this.to.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`);
    });
  }

  /** A page in a new private window, that shares nothing with the others. */
  async page(options) {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, { sessionId, browserContextId, ...options });
    this.pages.set(sessionId, page);
    await page.begin();
    return page;
  }

  async close() {
    if (!this.gone) {
      this.send('Browser.close').catch(() => {});
      const timer = setTimeout(() => stopProgram(this.child, 'SIGKILL'), 3000);
      await this.ended;
      clearTimeout(timer);
    }
    // On Windows its helpers hold the files for a moment longer.
    await rm(this.profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {});
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = 2500;

export class Page {
  constructor(browser, { sessionId, browserContextId, width = 1280, height = 800, inject = '', onEvent = () => {} }) {
    Object.assign(this, { browser, sessionId, browserContextId, width, height, inject, onEvent, open: new Map(), urls: new Map(), requests: 0, dialogs: [] });
  }

  send(method, params, timeout) {
    return this.browser.send(method, params, this.sessionId, timeout);
  }

  async begin() {
    await Promise.all(['Page', 'Runtime', 'Network'].map((d) => this.send(`${d}.enable`)));
    await this.size(this.width, this.height);
    if (this.inject) await this.send('Page.addScriptToEvaluateOnNewDocument', { source: this.inject });
  }

  size(width, height, mobile = false) {
    return this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }

  heard(method, p) {
    switch (method) {
      case 'Page.javascriptDialogOpening':
        this.dialogs.push(p.message);
        // A question gets "no". Nothing may be deleted because a test said yes.
        this.send('Page.handleJavaScriptDialog', { accept: p.type === 'alert' || p.type === 'beforeunload' }).catch(() => {});
        break;
      case 'Runtime.exceptionThrown': {
        const e = p.exceptionDetails;
        this.onEvent({ type: 'exception', text: String(e.exception?.description ?? e.exception?.value ?? e.text).split('\n')[0], url: e.url ?? '' });
        break;
      }
      case 'Runtime.consoleAPICalled':
        if (p.type === 'error') this.onEvent({ type: 'console', text: p.args.map((a) => a.value ?? a.description ?? '').join(' ').split('\n')[0] });
        break;
      case 'Network.requestWillBeSent':
        this.requests++;
        this.open.set(p.requestId, Date.now());
        this.urls.set(p.requestId, { url: p.request.url, method: p.request.method });
        break;
      case 'Network.responseReceived': {
        const { url, status } = p.response;
        if (p.type === 'Document') this.status = status;
        if (status >= 400) this.onEvent({ type: 'response', url, status, kind: p.type, method: this.urls.get(p.requestId)?.method ?? 'GET' });
        // These stay open on purpose.
        if (p.type === 'EventSource') this.open.delete(p.requestId);
        break;
      }
      case 'Network.loadingFailed':
        if (!p.canceled && p.errorText !== 'net::ERR_ABORTED') this.onEvent({ type: 'unreachable', url: this.urls.get(p.requestId)?.url ?? '', text: p.errorText, kind: p.type });
        // falls through
      case 'Network.loadingFinished':
        this.open.delete(p.requestId);
        this.urls.delete(p.requestId);
        break;
      default:
    }
  }

  /** Runs `expression` in the page and gives back its value. */
  async run(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description?.split('\n')[0] ?? exceptionDetails.text);
    return result.value;
  }

  async go(url) {
    this.status = null;
    const { errorText } = await this.send('Page.navigate', { url }, 45_000);
    if (errorText && errorText !== 'net::ERR_ABORTED') throw new Error(errorText);
    await this.quiet({ least: 250 });
  }

  /** Waits until nothing loads and the page stops changing, or until `most`. */
  async quiet({ least = 120, most = 6000 } = {}) {
    const end = Date.now() + most;
    await wait(least);
    let last = null;
    for (let same = 0; same < 2 && Date.now() < end; ) {
      const now = await this.run('document.readyState + "|" + location.href + "|" + (document.body ? document.body.innerHTML.length + "|" + document.body.innerText.length : 0)').catch(() => null);
      const loading = [...this.open.values()].some((at) => Date.now() - at < LONG);
      same = now !== null && now === last && now.startsWith('complete') && !loading ? same + 1 : 0;
      last = now;
      await wait(60);
    }
  }

  /** Types like a person, so that the page may refuse a letter. */
  async type(text) {
    for (const letter of text) await this.send('Input.dispatchKeyEvent', { type: 'char', text: letter });
  }

  async press(key, code, extra = {}) {
    for (const type of ['keyDown', 'keyUp']) await this.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, ...(type === 'keyDown' && extra) });
  }

  async click(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }

  /** A picture of what is on screen, as a Buffer. */
  async picture() {
    const { data } = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    return Buffer.from(data, 'base64');
  }

  async close() {
    this.browser.pages.delete(this.sessionId);
    await this.browser.send('Target.disposeBrowserContext', { browserContextId: this.browserContextId }).catch(() => {});
  }
}
