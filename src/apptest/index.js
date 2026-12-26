// One test of an app from start to finish: start it, use it in a browser, stop
// it, and write down what was wrong in a page you can read.
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Browser, findBrowser, NO_BROWSER } from './browser.js';
import { Explorer } from './explore.js';
import { report } from './report.js';
import { isLocal, startApp } from './serve.js';

export { allGood, describeWalk } from './report.js';

const KEEP = 4;

/**
 * how: { command } or { url }. Resolves with { ok, problem, findings, notes,
 * skipped, pages, actions, tried, report, ms } and never rejects. ok is true
 * only when the app was really used and nothing was wrong.
 */
export async function testApp({ command = null, url = null }, { dir, out, signal, time, onStep = () => {}, launch = Browser.open } = {}) {
  const began = Date.now();
  const at = new Date();
  const place = path.join(out, `${at.toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${randomBytes(2).toString('hex')}`);
  const result = { ok: false, problem: null, findings: [], notes: [], skipped: [], pages: [], actions: 0, tried: 0, report: null, at: began, ms: 0, command, url };
  const pictures = [];
  let app = null;
  let browser = null;
  let walk = null;
  try {
    if (url && !isLocal(url)) throw new Error('Only an app on this computer can be tested, such as http://localhost:3000. The test presses buttons and sends forms.');
    if (launch === Browser.open && !findBrowser()) throw new Error(NO_BROWSER);
    await mkdir(place, { recursive: true });
    onStep('starts the app');
    app = url ? { url, close: async () => {} } : await startApp(command, { dir, signal });
    if (app.problem) {
      result.problem = app.problem;
      // An app that does not start is the first thing to repair.
      if (app.crash) result.findings.push({ id: 'start', kind: 'start', title: 'The app does not start', detail: [app.problem, app.out].filter(Boolean).join('\n'), where: '', steps: [`Run ${command}`], shot: null });
    } else {
      onStep('opens a browser');
      browser = await launch();
      walk = new Explorer(browser, app.url, { signal, onStep, ...(time && { time }), save: async (data) => {
        const file = `${String(pictures.length + 1).padStart(2, '0')}.jpg`;
        pictures.push({ file, data });
        await writeFile(path.join(place, file), data);
        return file;
      } });
      await walk.explore();
    }
  } catch (error) {
    result.problem = error.message.split('\n')[0];
  } finally {
    await browser?.close();
    if (app?.close) await app.close();
  }
  if (walk) {
    Object.assign(result, { findings: walk.findings, notes: [...walk.notes.keys()].slice(0, 12), skipped: [...walk.skipped].slice(0, 20), pages: walk.pages, actions: walk.actions, tried: walk.tried });
    if (signal?.aborted) result.problem = 'Stopped before the end.';
    else if (!walk.pages.length) result.problem ??= 'No page of the app could be opened.';
  }
  result.ms = Date.now() - began;
  result.ok = !result.problem && !result.findings.length;
  try {
    if (walk || result.findings.length) {
      result.report = path.join(place, 'report.html');
      await writeFile(result.report, report(result, { pictures, taken: walk?.pictures ?? [], at }));
    } else await rm(place, { recursive: true, force: true });
    // The last few are enough.
    const old = (await readdir(out)).sort().slice(0, -KEEP);
    for (const name of old) await rm(path.join(out, name), { recursive: true, force: true });
  } catch (error) {
    result.report = null;
    result.notes.push(`The report could not be saved: ${error.message}`);
  }
  return result;
}
