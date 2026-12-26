import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBrowser } from '../src/apptest/browser.js';
import { added, numbers, valueFor } from '../src/apptest/explore.js';
import { testApp } from '../src/apptest/index.js';
import { report } from '../src/apptest/report.js';
import { isLocal, serveFiles, startApp, startIdeas } from '../src/apptest/serve.js';

const APPS = fileURLToPath(new URL('./apps', import.meta.url));
const browser = findBrowser() ? {} : { skip: 'no browser on this computer' };
const folder = async (t, files = {}) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-app-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
};
const run = async (t, app, command = 'files:.', more = {}) => {
  const out = await folder(t);
  return testApp({ command }, { dir: path.isAbsolute(app) ? app : path.join(APPS, app), out, ...more });
};

test('reads numbers the way people write them', () => {
  assert.deepEqual(numbers('₹1,200.50 and 1,00,000, T3 is no number, -4'), [1200.5, 100000, -4]);
  assert.deepEqual(added('a\nb', 'a\nb\nb\nc'), ['b', 'c']);
});

test('types what a field asks for', () => {
  const field = (kind, label, more) => ({ kind, label, hint: '', min: '', max: '', most: 0, mode: '', ...more });
  assert.equal(valueFor(field('text', 'Amount (₹)')), '1200');
  assert.equal(valueFor(field('number', 'Price', { max: '100' })), '100');
  assert.equal(valueFor(field('number', 'Plates', { min: '3' })), '3');
  assert.equal(valueFor(field('text', 'Your e-mail')), 'asha@example.com');
  assert.notEqual(valueFor(field('text', 'Name'), 0), valueFor(field('text', 'Name'), 1));
  assert.equal(valueFor(field('text', 'Name', { most: 2 })), 'As');
});

test('only an app on this computer is tested', async (t) => {
  for (const url of ['http://localhost:3000', 'http://127.0.0.1:80/x', 'http://[::1]:5000']) assert.ok(isLocal(url), url);
  for (const url of ['https://example.com', 'http://localhost.evil.com', 'http://evil@localhost', 'file:///etc/passwd', 'http://192.168.1.1', 'x']) assert.ok(!isLocal(url), url);
  const got = await testApp({ url: 'https://example.com' }, { out: await folder(t) });
  assert.match(got.problem, /Only an app on this computer/);
  assert.equal(got.ok, false);
});

test('offers ways to start an app and chooses none', async (t) => {
  const dir = await folder(t, { 'package.json': JSON.stringify({ scripts: { dev: 'vite', start: 'node x.js', test: 'node --test' } }), 'pnpm-lock.yaml': '', 'public/index.html': 'x' });
  assert.deepEqual(startIdeas(dir), [{ command: 'pnpm run dev', means: 'dev: vite' }, { command: 'pnpm run start', means: 'start: node x.js' }, { command: 'files:public', means: null }]);
  assert.deepEqual(startIdeas(path.join(APPS, 'crashy')).map((s) => s.command), ['node server.js']);
  assert.deepEqual(startIdeas(await folder(t)), []);
});

test('plain files: only what is in the folder, and nothing hidden', async (t) => {
  const dir = await folder(t, { 'site/index.html': 'hello', 'site/.env': 'KEY=1', 'secret.txt': 'no' });
  if (process.platform !== 'win32') await symlink(path.join(dir, 'secret.txt'), path.join(dir, 'site/link.txt'));
  const site = await serveFiles(path.join(dir, 'site'));
  t.after(() => site.close());
  const get = async (p) => (await fetch(new URL(p, site.url))).status;
  assert.equal(await (await fetch(site.url)).text(), 'hello');
  assert.deepEqual([await get('.env'), await get('%2e%2e/secret.txt'), await get('..%2fsecret.txt'), await get('link.txt'), await get('none')], [404, 404, 404, 404, 404]);
});

test('starts an app without your keys, and stops all of it', async (t) => {
  const dir = await folder(t, { 'server.mjs': "import http from 'node:http'; http.createServer((q, s) => s.setHeader('content-type', 'text/html').end(process.env.MY_API_KEY ?? 'no key')).listen(process.env.PORT)" });
  process.env.MY_API_KEY = 'secret';
  t.after(() => delete process.env.MY_API_KEY);
  const app = await startApp('node server.mjs', { dir });
  assert.equal(await (await fetch(app.url)).text(), 'no key');
  await app.close();
  await assert.rejects(fetch(app.url));
});

test('says why an app does not start', async (t) => {
  const broken = await startApp('node server.mjs', { dir: await folder(t, { 'server.mjs': "throw new Error('no database')" }) });
  assert.match(broken.problem, /exit code 1/);
  assert.match(broken.out, /no database/);
  assert.equal(broken.crash, true);
  const silent = await startApp('node server.mjs', { dir: await folder(t, { 'server.mjs': 'setInterval(() => {}, 1000)' }), time: 1200 });
  assert.match(silent.problem, /Nothing answered/);
  const empty = await startApp('npm run dev', { dir: await folder(t, { 'package.json': '{"dependencies":{"vite":"8"}}' }) });
  assert.match(empty.problem, /not installed/);
  assert.equal(empty.crash, false, 'that is not a bug of the app');
});

test('finds that 1,200 is taken as 1, and says how to see it', browser, async (t) => {
  const got = await run(t, 'splitter');
  assert.deepEqual(got.findings.map((f) => f.kind), ['number'], JSON.stringify(got, null, 1));
  const [bug] = got.findings;
  assert.match(bug.detail, /1200\.00.*1\.00/s);
  assert.equal(bug.steps[0], 'Open /');
  assert.match(bug.steps.at(-1), /"Amount": 1,200.*Press "Add expense"/);
  assert.deepEqual(got.skipped, ['Clear all'], 'what cannot be undone is never pressed');
  const html = await readFile(got.report, 'utf8');
  assert.match(html, /data:image\/jpeg;base64,/);
});

test('finds it behind a dialog, with a list whose ids are new each time', browser, async (t) => {
  const got = await run(t, 'dialog');
  assert.deepEqual(got.findings.map((f) => f.kind), ['number'], JSON.stringify(got.findings));
  assert.match(got.findings[0].detail, /1,200 it shows "Test dinner ₹1\.00 by Asha"/);
  assert.equal(got.findings[0].steps.filter((s) => /^Fill in "Friend's name": \w+\.$/.test(s)).length, 1, 'what was filled in twice is said once');
});

test('finds nothing in the same app when the comma works', browser, async (t) => {
  const got = await run(t, 'splitter-fixed');
  assert.deepEqual([got.ok, got.problem, got.findings], [true, null, []]);
  assert.ok(got.actions >= 4 && got.tried >= 4);
});

test('an amount that is refused, or where a comma cannot be typed, is no bug', browser, async (t) => {
  const form = (type, act) => `<!doctype html><form onsubmit="event.preventDefault();const v=a.value;${act}"><label>Amount <input id="a" type="${type}"></label><button>Add</button></form><ul id="l"></ul>`;
  const dir = await folder(t, {
    'refuse/index.html': form('text', "if(!/^\\d+$/.test(v)){m.textContent='Only digits, at least 1';return}l.innerHTML+='<li>'+Number(v)+'</li>'").replace('<ul', '<p id="m"></p><ul'),
    'number/index.html': form('number', "if(v)l.innerHTML+='<li>'+Number(v)+'</li>'"),
  });
  const [refuse, number] = await Promise.all(['refuse', 'number'].map((n) => run(t, path.join(dir, n))));
  assert.deepEqual(refuse.findings, []);
  assert.deepEqual(number.findings, []);
});

test('uses a field that waits for Enter, and says so when there is nothing to use', browser, async (t) => {
  const dir = await folder(t, {
    'todo/index.html': `<!doctype html><input id="n" placeholder="What needs to be done?"><ul id="l"></ul><script>n.onkeydown=e=>{if(e.key==='Enter'&&n.value){l.innerHTML+='<li>'+n.value+'</li>';n.value=''}}</script>`,
    'plain/index.html': '<!doctype html><h1>Hello</h1>',
    'near/index.html': `<!doctype html><div><input id="n" placeholder="Name"><button onclick="l.append(n.value+' ');n.value=''">Add</button></div><p id="l"></p>`,
  });
  const [todo, plain, near] = await Promise.all(['todo', 'plain', 'near'].map((n) => run(t, path.join(dir, n))));
  assert.deepEqual(todo.findings.map((f) => f.kind), ['markup'], JSON.stringify(todo, null, 1));
  assert.match(todo.findings[0].steps.at(-1), /Press Enter$/);
  assert.equal(plain.actions, 0);
  assert.match(plain.notes[0], /only looked/);
  assert.match(await readFile(plain.report, 'utf8'), /could not press anything/);
  assert.deepEqual([near.findings, near.actions], [[], 2], 'the button is enough, so Enter is not tried too');
});

test('waits for an app that loads or answers slowly', browser, async (t) => {
  const dir = await folder(t, { 'index.html': `<!doctype html><div id="x">Loading</div><script>setTimeout(() => {
    x.innerHTML = '<label>Amount <input id="a"></label><button id="b">Save</button><ul id="l"></ul>';
    b.onclick = () => { b.disabled = true; setTimeout(() => { const li = document.createElement('li'); li.textContent = 'Saved ' + parseInt(a.value); l.append(li); b.disabled = false; }, 900); };
  }, 1200);</script>` });
  const got = await run(t, dir);
  assert.ok(got.actions > 0, 'it used the app');
  assert.ok(got.findings.some((f) => f.kind === 'number'), JSON.stringify(got.findings));
});

test('goes through a form whose button stays the same at each step', browser, async (t) => {
  const dir = await folder(t, { 'index.html': `<!doctype html><form id="f"><div id="s"></div><button>Next</button></form><p id="o"></p><script>let i = 0; const d = [], S = ['Your name', 'Guests', 'Budget'];
    const show = () => { if (i < 3) s.innerHTML = '<label>' + S[i] + ' <input id="v"></label>'; else { f.hidden = true; o.textContent = 'Budget ' + parseFloat(d[2]); } };
    f.onsubmit = (e) => { e.preventDefault(); if (!v.value) return; d[i++] = v.value; show(); }; show();</script>` });
  const got = await run(t, dir);
  assert.deepEqual(got.findings.map((f) => f.kind), ['number'], JSON.stringify(got.findings));
  assert.match(got.findings[0].detail, /"Budget 1"/);
});

test('fills in the fields of a web component', browser, async (t) => {
  const dir = await folder(t, { 'index.html': `<!doctype html><x-pay></x-pay><script>customElements.define('x-pay', class extends HTMLElement { connectedCallback() {
    const r = this.attachShadow({ mode: 'open' }); r.innerHTML = '<label>Price <input></label><button>Add tax</button><p></p>';
    r.querySelector('button').onclick = () => { r.querySelector('p').textContent = 'With tax ' + (parseFloat(r.querySelector('input').value) * 1.18).toFixed(2); };
  } });</script>` });
  const got = await run(t, dir);
  assert.deepEqual(got.findings.map((f) => f.kind), ['number', 'nonsense'], JSON.stringify(got.findings));
});

test('without a browser it says what to install', async (t) => {
  const old = process.env.CREWDRAFT_BROWSER;
  process.env.CREWDRAFT_BROWSER = path.join(APPS, 'no-such-browser');
  t.after(() => (old === undefined ? delete process.env.CREWDRAFT_BROWSER : (process.env.CREWDRAFT_BROWSER = old)));
  const got = await run(t, 'splitter');
  assert.match(got.problem, /Install Chrome, Edge/);
  assert.equal(got.findings.length, 0);
});

test('words from the app cannot do anything in the report', () => {
  const html = report({ findings: [{ title: 'x', detail: '<script>alert(1)</script>', steps: ['"><img src=x onerror=y>'] }], notes: ['<b>'], skipped: [], pages: [], actions: 1, tried: 0, ms: 1000, command: 'npm run dev' });
  assert.ok(!/<script|<img|<b>/.test(html));
  assert.match(html, /default-src 'none'/);
});
