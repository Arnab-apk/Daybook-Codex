// Uses an app the way a person who tries everything would: opens its pages,
// fills in what it finds, presses the buttons, and then does it again with the
// values people really type, such as 1,200. No model is asked, so it is free
// and gives the same answer twice.
//
// It reports only what is wrong for any app: an error, a NaN on the page, a
// number that became another one. What your app is meant to do it cannot know.
import { INPAGE } from './inpage.js';
import { isLocal } from './serve.js';

const MOST_PAGES = 8;
const MOST_ACTIONS = 14; // On one page.
const MOST_PICTURES = 24;
const MOST_PARTS = 6; // Steps of one form.
const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

// Things that cannot be taken back, or that reach other people. They are named
// in the report and never pressed.
const CAREFUL = /\b(pay|buy|purchase|checkout|check out|place order|order now|subscribe|donate|send|e-?mail (?:me|us|it|them)|sms|invite|publish|post|tweet|deploy|transfer|withdraw|delete|remove|erase|clear|reset|wipe|destroy|discard|log ?out|sign ?out|deactivate|cancel (?:my|the)? ?(?:account|plan|subscription))\b|^[×✕✖🗑🗙xX]\uFE0F?$/iu;
const ELSEWHERE = /\b(google|github|facebook|apple|microsoft|twitter|linkedin|discord)\b/i;
const SILENT = /\b(copy|print|download|export|share|save as)\b/i;
const MONEY = /amount|price|cost|total|paid|budget|salary|income|rent|fee|spent|expense|balance|₹|\$|€|£|\brs\.?\b|\binr\b/i;
const PERSON = /name|person|member|friend|participant|people|guest|player|user/i;
const NONSENSE = /\bNaN\b|\[object [A-Z]\w+\]|\bInvalid Date\b|(?<![\w-])-?Infinity\b|(?<![\w'"`/.-])undefined(?![\w'"`/-])/;
const PEOPLE = ['Asha', 'Ravi', 'Meera', 'Kabir', 'Zoya', 'Dev'];

export const AMOUNT = 1200;
export const TYPED = '1,200';
const PLANT = 'Asha <b data-crewtest>Rao</b>';

/** Every number in a text. `₹1,200.50` and `1,00,000` are one number each. */
export function numbers(text) {
  return [...text.matchAll(/(?<![\w.])-?\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter(Number.isFinite);
}

/** The lines that are in `after` and were not in `before`. */
export function added(before, after) {
  const left = new Map();
  for (const l of before.split('\n')) left.set(l.trim(), (left.get(l.trim()) ?? 0) + 1);
  return after.split('\n').map((l) => l.trim()).filter((l) => {
    if (!l) return false;
    const n = left.get(l) ?? 0;
    if (n) left.set(l, n - 1);
    return !n;
  });
}

/** A line without its numbers. An entry looks the same each time, and a message about a mistake does not. */
const shape = (l) => l.replace(/-?\d[\d,.]*/g, '#').trim();

const quote = (s, max = 120) => `"${String(s).replace(/\s+/g, ' ').trim().slice(0, max)}"`;
const isMoney = (f) => ['text', 'number', 'tel', 'search'].includes(f.kind) && MONEY.test(`${f.label} ${f.hint}`);
const pathOf = (url) => {
  const u = new URL(url);
  return `${u.pathname}${u.search}${/^#!?\//.test(u.hash) ? u.hash : ''}`;
};

/** What to type into a field, from what it says about itself. `turn` gives the second person another name. */
export function valueFor(field, turn = 0) {
  const about = `${field.label} ${field.hint}`;
  const cut = (s) => (field.most ? s.slice(0, field.most) : s);
  switch (field.kind) {
    case 'email': return `asha${turn || ''}@example.com`;
    case 'password': return 'Test-1234!';
    case 'tel': return '9876543210';
    case 'url': return 'https://example.com';
    case 'number': {
      const wish = MONEY.test(about) ? AMOUNT : /year/i.test(about) ? 2026 : /age\b/i.test(about) ? 30 : 2;
      const [min, max] = [field.min, field.max].map((v) => (v === '' ? null : Number(v)));
      return String(max !== null && wish > max ? max : min !== null && wish < min ? min : wish);
    }
    case 'pick': {
      const day = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
      return { date: day.slice(0, 10), time: '10:30', 'datetime-local': `${day.slice(0, 10)}T10:30`, month: day.slice(0, 7), week: `${day.slice(0, 4)}-W20`, color: '#3366cc', range: field.max || '50' }[field.type] ?? '';
    }
    default:
      if (/e-?mail/i.test(about)) return `asha${turn || ''}@example.com`;
      if (/phone|mobile/i.test(about)) return '9876543210';
      if (field.mode === 'decimal' || field.mode === 'numeric' || MONEY.test(about)) return cut(MONEY.test(about) ? String(AMOUNT) : '2');
      if (/\b(qty|quantity|count|how many|age)\b/i.test(about)) return '2';
      if (PERSON.test(about)) return cut(PEOPLE[turn % PEOPLE.length]);
      return cut(turn ? `Test dinner ${turn + 1}` : 'Test dinner');
  }
}

const said = (fills) => `Fill in ${fills.map((f) => `${quote(f.field.label || f.field.kind, 40)}: ${f.field.kind === 'password' ? 'a password' : f.value === true ? 'chosen' : f.value}`).join(', ')}`;

/** From where this page was opened. What came before matters only after a sign-in. */
const brief = (steps) => {
  const start = steps.some((s) => s.includes(': a password')) ? 0 : Math.max(0, steps.findLastIndex((s) => s.startsWith('Open ')));
  return steps.slice(start).slice(-14);
};

class Stopped extends Error {}

export class Explorer {
  /** save(buffer, about) keeps a picture and returns its name. */
  constructor(browser, start, { save = async () => null, onStep = () => {}, signal, time = 150_000 } = {}) {
    Object.assign(this, { browser, start, origin: new URL(start).origin, save, onStep, signal, until: Date.now() + time, limit: time });
    Object.assign(this, { findings: [], notes: new Map(), skipped: new Set(), pages: [], pictures: [], actions: 0, tried: 0, trail: [], parts: new Map(), seen: new Set(), heard: [], late: false });
  }

  check() {
    if (this.signal?.aborted) throw new Stopped('Stopped.');
    if (Date.now() > this.until) {
      this.late = true;
      throw new Stopped('Out of time.');
    }
  }

  step(text) {
    this.check();
    this.onStep(text);
  }

  note(text) {
    this.notes.set(text, true);
  }

  open(list = this.heard) {
    return this.browser.page({ ...DESK, inject: INPAGE, onEvent: (e) => list.push(e) });
  }

  look(page) {
    return page.run('window.__crew.look()');
  }

  /** "Next" is another button when it comes with only new fields. A form that grew is still the same form. */
  part(where, control) {
    if (!control.fields.length) return control.key;
    const key = `${where}|${control.key}`;
    const parts = this.parts.get(key) ?? this.parts.set(key, []).get(key);
    let at = parts.findIndex((p) => control.fields.some((f) => p.has(f)));
    if (at < 0) at = parts.length < MOST_PARTS ? parts.push(new Set()) - 1 : parts.length - 1;
    for (const f of control.fields) parts[at].add(f);
    return `${control.key}|${at}`;
  }

  /** Many apps show "Loading" first. While there is nothing to use yet, it waits a little. */
  async settled(page) {
    let look = await this.look(page);
    for (let i = 0; i < 12 && page.status < 400 && !look.controls.some((c) => c.kind !== 'link'); i++) {
      this.check();
      await new Promise((r) => setTimeout(r, 250));
      look = await this.look(page);
    }
    return look;
  }

  async picture(page, about) {
    if (this.pictures.length >= MOST_PICTURES) return null;
    const file = await this.save(await page.picture(), about).catch(() => null);
    if (file) this.pictures.push({ file, about });
    return file;
  }

  /** One thing that is wrong. The same thing found twice counts once. */
  async found(page, finding, steps = this.words()) {
    const id = `${finding.kind}|${finding.about ?? finding.title}`.replace(/\d+/g, '#');
    if (this.seen.has(id)) return;
    this.seen.add(id);
    const { about, ...rest } = finding;
    this.findings.push({ id, ...rest, steps, shot: page ? await this.picture(page, finding.title) : null });
  }

  words(trail = this.trail) {
    return brief(trail.map((s) => s.words));
  }

  // ---- doing things

  async fill(page, field, value) {
    const key = JSON.stringify(field.key);
    if (field.kind === 'select' || field.kind === 'pick') return page.run(`window.__crew.set(${key}, ${JSON.stringify(value)})`);
    if (field.kind === 'checkbox' || field.kind === 'radio') return this.press(page, field.key);
    if (!(await page.run(`window.__crew.focus(${key})`))) return false;
    await page.press('Backspace', 8);
    await page.type(value);
    return true;
  }

  async press(page, key) {
    const spot = await page.run(`window.__crew.spot(${JSON.stringify(key)})`);
    if (!spot) return false;
    if (spot.covered) await page.run(`window.__crew.press(${JSON.stringify(key)})`);
    else await page.click(spot.x, spot.y);
    return true;
  }

  /** What will be typed before a button is pressed. */
  plan(look, control, turn) {
    const fields = control.fields.map((k) => look.controls.find((c) => c.key === k)).filter(Boolean);
    const fills = [];
    const groups = new Set();
    const boxes = fields.filter((f) => f.kind === 'checkbox');
    for (const f of fields) {
      if (f.kind === 'checkbox') {
        // "Split between": without anybody chosen, nothing can happen.
        if (!boxes.some((b) => b.checked)) fills.push({ field: f, value: true });
      } else if (f.kind === 'radio') {
        if (!groups.has(f.group) && !fields.some((o) => o.kind === 'radio' && o.group === f.group && o.checked)) fills.push({ field: f, value: true });
        groups.add(f.group);
      } else if (f.kind === 'select') {
        const first = f.options.find((o) => o !== '');
        if (!f.value && first) fills.push({ field: f, value: first });
      } else if (f.kind === 'pick') {
        if (!f.value || f.type === 'range') fills.push({ field: f, value: valueFor(f) });
      } else fills.push({ field: f, value: valueFor(f, turn) });
    }
    return fills;
  }

  /** The page after a press. An app may need a moment: its button is off meanwhile, or nothing has changed yet. */
  async answer(page, control, before) {
    let look = await this.look(page);
    const began = Date.now();
    const waits = () => {
      if (page.dialogs.length) return 0;
      // An empty form also turns its button off. That is no waiting.
      const kept = control.fields.length && control.fields.every((key) => look.controls.some((c) => c.key === key && c.value === before.controls.find((b) => b.key === key)?.value));
      const off = (l) => l.controls.filter((c) => c.kind === 'button' && c.disabled).length;
      if (kept && off(look) > off(before)) return 3000;
      return control.fields.length && look.print === before.print && look.url === before.url ? 1200 : 0;
    };
    while (Date.now() - began < waits()) {
      this.check();
      await new Promise((r) => setTimeout(r, 150));
      look = await this.look(page);
    }
    return look;
  }

  /** Fills and presses. Returns the page before and after. */
  async act(page, { control, fills }) {
    const from = await this.look(page);
    page.dialogs = [];
    const { requests } = page;
    for (const { field, value } of fills) await this.fill(page, field, value);
    if (fills.length) await page.quiet({ least: 60, most: 1500 });
    const before = await this.look(page);
    if (control.kind === 'enter') {
      await page.run(`window.__crew.focus(${JSON.stringify(control.field)})`);
      await page.press('Enter', 13, { text: '\r' });
    } else await this.press(page, control.key);
    await page.quiet();
    const after = await this.answer(page, control, before);
    const said = page.dialogs.splice(0);
    return { from, before, after, said, news: [...added(from.text, after.text), ...said], busy: page.requests > requests, same: before.print === after.print && before.url === after.url && !said.length };
  }

  // ---- looking for what is wrong

  /** What is wrong with a page in any app. */
  async judge(page, look, heard = this.heard, steps = this.words()) {
    const where = pathOf(look.url);
    if (look.overlay) await this.found(page, { kind: 'overlay', title: 'The app shows a build error instead of the page', detail: look.overlay, about: 'overlay', where }, steps);
    for (const e of heard.splice(0)) {
      if (e.type === 'exception') await this.found(page, { kind: 'exception', title: 'A script on the page crashed', detail: e.text.slice(0, 400), about: e.text, where }, steps);
      else if (e.type === 'response' && e.url.startsWith(this.origin)) {
        const what = `${e.method} ${pathOf(e.url)}`;
        if (e.status >= 500) await this.found(page, { kind: 'server', title: `The server failed with error ${e.status}`, detail: `${what} answered ${e.status}.`, about: what.split('?')[0], where }, steps);
        else if (e.status === 404 && ['Script', 'Stylesheet', 'Image', 'Font'].includes(e.kind) && !/favicon/.test(e.url)) await this.found(page, { kind: 'missing', title: 'A file that the page needs is missing', detail: `${what} answered 404.`, about: what, where }, steps);
        else if (e.status === 404 && ['Fetch', 'XHR'].includes(e.kind)) this.note(`${what} answered 404. That can be right, when it asked for something that is not there.`);
      } else if (e.type === 'response' && isLocal(e.url) && e.status >= 500) await this.found(page, { kind: 'server', title: `The server failed with error ${e.status}`, detail: `${e.method} ${e.url.slice(0, 200)} answered ${e.status}.`, about: `${e.method} ${e.url.split('?')[0]}`, where }, steps);
      else if (e.type === 'unreachable' && isLocal(e.url)) await this.found(page, { kind: 'server', title: 'The page asked a server that does not answer', detail: `${e.url.slice(0, 200)}: ${e.text}`, about: new URL(e.url).origin, where }, steps);
      else if (e.type === 'unreachable' && /^https?:/.test(e.url)) this.note(`Could not load ${new URL(e.url).origin}. The page may look different without it.`);
      else if (e.type === 'console' && e.text) this.note(`The page logged an error: ${e.text.slice(0, 200)}`);
    }
    const bad = look.text.split('\n').find((l) => NONSENSE.test(l));
    if (bad) await this.found(page, { kind: 'nonsense', title: `The page shows ${bad.match(NONSENSE)[0]}`, detail: `It says: ${quote(bad)}`, about: bad.match(NONSENSE)[0], where }, steps);
    for (const url of look.broken) if (url.startsWith(this.origin)) await this.found(page, { kind: 'missing', title: 'A picture on the page is broken', detail: pathOf(url), about: url, where }, steps);
  }

  /** The page as a phone shows it. */
  async phone(page, where) {
    await page.size(PHONE.width, PHONE.height, true);
    await page.quiet({ least: 150, most: 1500 });
    const over = await page.run('window.__crew.wide()');
    if (over > 8) await this.found(page, { kind: 'wide', title: 'The page is wider than a phone', detail: `On a screen ${PHONE.width} wide it sticks out by ${over}, so people have to scroll sideways.`, about: `wide ${where}`, where }, [...this.words(), `Look at ${where} on a phone, ${PHONE.width} wide`]);
    else await this.picture(page, `${where} on a phone`);
    await page.size(DESK.width, DESK.height);
    await page.quiet({ least: 60, most: 1000 });
  }

  // ---- the walk

  /** Opens every page it can find and uses it. Never rejects because of the app. */
  async explore() {
    let page;
    try {
      page = await this.open();
      const queue = [{ url: this.start, from: null }];
      const known = new Set([pathOf(this.start)]);
      while (queue.length && this.pages.length < MOST_PAGES) {
        const next = queue.shift();
        const links = await this.visit(page, next);
        for (const url of links) {
          const at = pathOf(url);
          if (known.has(at)) continue;
          known.add(at);
          queue.push({ url, from: next.url });
        }
      }
      if (queue.length) this.note(`It looked at ${this.pages.length} pages and left out ${queue.length} more.`);
      await page.close();
      page = null;
      await this.probe();
    } catch (error) {
      if (!(error instanceof Stopped)) {
        if (this.browser.gone || !this.pages.length) throw error;
        this.note(`It had to stop early: ${error.message}`);
      }
    } finally {
      await page?.close();
    }
    if (!this.actions && this.pages.length) this.note('It found no button or form that it could use, so it only looked at the pages. Try the app yourself.');
    if (this.late) this.note(`It stopped after ${Math.round(this.limit / 1000)} seconds. Some of the app was not tried.`);
    return this;
  }

  async visit(page, { url, from }) {
    const where = pathOf(url);
    this.step(`opens ${where}`);
    this.trail.push({ go: url, words: `Open ${where}` });
    await page.go(url);
    const look = await this.settled(page);
    // It may have sent us to a login page, or to somewhere else completely.
    if (new URL(look.url).origin !== this.origin) {
      this.note(`${where} leads to another site, which was not tested.`);
      return [];
    }
    this.pages.push(where);
    if (page.status >= 400) {
      await this.found(page, { kind: 'dead', title: from ? `A link leads to a page that fails with error ${page.status}` : `The page fails with error ${page.status}`, detail: `${where}${from ? `, linked from ${pathOf(from)}` : ''}, answered ${page.status}.`, about: `dead ${where}`, where });
      this.heard.length = 0;
      return [];
    }
    if (!look.text.trim() && !look.things) await this.found(page, { kind: 'blank', title: 'The page is empty', detail: `${where} shows nothing at all.`, about: `blank ${where}`, where });
    else await this.picture(page, where);
    await this.judge(page, look);
    const links = new Set();
    const collect = (l) => {
      for (const c of l.controls) {
        if (c.kind !== 'link' || c.away || CAREFUL.test(c.label)) continue;
        if (c.href.startsWith(`${this.origin}/`) && !/\.(pdf|zip|csv|png|jpe?g|svg|mp4|json|xml|txt)$/i.test(new URL(c.href).pathname) && !/log-?out|sign-?out|delete|remove/i.test(c.href)) links.add(c.href);
      }
    };
    collect(look);
    await this.use(page, where, collect);
    await this.phone(page, where);
    // What was saved has to survive a reload.
    this.step(`loads ${where} again`);
    this.trail.push({ go: url, words: 'Load the page again' });
    await page.go((await this.look(page)).url);
    await this.judge(page, await this.look(page));
    this.trail.pop();
    return links;
  }

  /** Presses what can be pressed on one page. */
  async use(page, where, collect) {
    const times = new Map();
    const dull = new Set(); // Did nothing, so it gets a second chance after the others.
    const sleeping = new Set();
    const id = (c) => this.part(where, c);
    const used = new Set(); // Fields that a button took, so they need no Enter.
    for (let n = 0; n < MOST_ACTIONS; n++) {
      const look = await this.look(page);
      const usable = look.controls.filter((c) => (c.kind === 'button' || c.kind === 'enter') && !sleeping.has(c.key) && !(c.alone && used.has(c.field)));
      const free = usable.filter((c) => {
        if (c.kind === 'button' && (CAREFUL.test(c.label) || ELSEWHERE.test(c.label))) {
          if (c.label) this.skipped.add(c.label);
          return false;
        }
        return true;
      });
      // A form is used twice, because one person or one expense shows little.
      // One of many buttons with the same name stands for all of them.
      const want = (c) => (c.nth > 2 ? 0 : c.fields.length ? 2 : 1);
      const count = (c) => times.get(id(c)) ?? 0;
      const control = free.find((c) => !dull.has(id(c)) && count(c) < want(c)) ?? free.find((c) => dull.has(id(c)) && c.fields.length && count(c) < 2);
      if (!control) return;
      const turn = count(control);
      times.set(id(control), turn + 1);
      const fills = this.plan(look, control, turn);
      const name = control.label || 'a button without a name';
      if (control.disabled) {
        // It may wake up once the fields are filled.
        for (const { field, value } of fills) await this.fill(page, field, value);
        await page.quiet({ least: 60, most: 1000 });
        const now = (await this.look(page)).controls.find((c) => c.key === control.key);
        if (!now || now.disabled) {
          if (turn) sleeping.add(control.key);
          else dull.add(id(control));
          this.keepFills(fills);
          continue;
        }
      }
      this.step(control.kind === 'enter' ? `fills in ${name} and presses Enter` : `presses ${name}`);
      this.actions++;
      const typed = fills.some((f) => typeof f.value === 'string' && f.field.kind !== 'select');
      const words = `${typed ? `${said(fills.filter((f) => f.value !== true && f.field.kind !== 'select'))}. ` : ''}${control.kind === 'enter' ? 'Press Enter' : `Press ${quote(name, 60)}`}`;
      const move = { control, fills, words, where };
      this.trail.push(move);
      const known = this.findings.length;
      const got = await this.act(page, move);
      Object.assign(move, { news: got.news, before: got.from.text });
      await this.judge(page, got.after);
      if (got.same && !got.busy) {
        dull.add(id(control));
        if (turn || !control.fields.length) if (!SILENT.test(name) && !control.alone && known === this.findings.length) this.note(`Nothing visible happened after a press on ${quote(name, 60)} on ${where}.`);
        this.trail.pop();
        this.keepFills(fills);
        continue;
      }
      dull.delete(id(control));
      if (control.kind === 'button') for (const { field, value } of fills) if (!got.after.controls.some((c) => c.key === field.key && c.value === value)) used.add(field.key);
      collect(got.after);
      const { origin } = new URL(got.after.url);
      if (origin !== this.origin || pathOf(got.after.url) !== pathOf(got.from.url)) {
        if (origin === this.origin) {
          // Where it went is a page of its own. Come back and go on here.
          links(got.after.url, collect);
          await this.picture(page, `After ${name}`);
        } else this.note(`${quote(name, 60)} leads to another site, which was not tested.`);
        const back = new URL(where, this.origin).href;
        this.trail.push({ go: back, words: `Go back to ${where}` });
        await page.go(back);
        await this.judge(page, await this.look(page));
      }
    }
  }

  /** The button did nothing, but what was filled in is still there for the next one. */
  keepFills(fills) {
    if (!fills.length) return;
    // The same fields filled in again: only the last time counts.
    if (this.trail.at(-1)?.only && this.trail.at(-1).fills.every((f) => fills.some((o) => o.field.key === f.field.key))) this.trail.pop();
    this.trail.push({ only: true, fills, words: `${said(fills)}.` });
  }

  // ---- once more, with what people really type

  /** Does the same again in a new window, with one step changed. */
  async replay(index, change) {
    const heard = [];
    const page = await this.open(heard);
    const steps = [];
    try {
      const last = this.trail[index];
      for (const step of this.trail.slice(0, index)) {
        this.check();
        steps.push(step.words);
        if (step.go) {
          await page.go(step.go);
          await this.settled(page);
        } else if (step.only) for (const { field, value } of step.fills) await this.fill(page, field, value);
        else await this.act(page, step);
      }
      heard.length = 0; // What went wrong before was reported before.
      const move = { ...last, fills: change(last.fills) };
      const got = await this.act(page, move);
      return { page, got, heard, steps };
    } catch (error) {
      await page.close();
      throw error;
    }
  }

  async probe() {
    const done = new Set();
    for (const [index, step] of this.trail.entries()) {
      if (step.go || step.only || done.has(`${step.where}|${this.part(step.where, step.control)}`)) continue;
      const texts = step.fills.filter((f) => ['text', 'search'].includes(f.field.kind));
      const money = step.fills.find((f) => isMoney(f.field) && Number(f.value) === AMOUNT);
      if (!money && !texts.length) continue;
      // Outside a form, a button may only stand near a field and not use it.
      if (!step.control.form && !money && !texts.some((f) => step.news.some((l) => l.includes(f.value)))) continue;
      done.add(`${step.where}|${this.part(step.where, step.control)}`);
      const name = quote(step.control.label || 'the button', 60);
      const swap = (field, value) => (fills) => fills.map((f) => (f.field.key === field.key ? { ...f, value } : f));
      const other = texts.find((f) => f !== money);
      const jobs = [
        money && { label: `types ${TYPED} as an amount`, change: swap(money.field, TYPED), typed: `${quote(money.field.label || 'the amount', 40)}: ${TYPED}`, judge: (r) => this.comma(index, r, swap(money.field, String(AMOUNT))) },
        other && { label: 'types HTML as a name', change: swap(other.field, PLANT), typed: `${quote(other.field.label || 'the text', 40)}: ${PLANT}`, judge: (r) => r.got.after.planted && { kind: 'markup', title: 'Text that people type becomes part of the page', detail: 'HTML that was typed into a field was put on the page as HTML. Anybody who can type there can run code in the browser of others.', about: `markup ${step.where}` } },
        { label: `presses ${step.control.label || 'the button'} with nothing filled in`, change: (fills) => fills.map((f) => (['text', 'search', 'number', 'email', 'password', 'tel', 'url'].includes(f.field.kind) ? { ...f, value: '' } : f)), typed: 'nothing', judge: () => null },
      ].filter(Boolean);
      for (const job of jobs) {
        this.step(job.label);
        this.tried++;
        const result = await this.replay(index, job.change);
        const steps = [...brief(result.steps), `${job.typed === 'nothing' ? 'Leave every field empty' : `Fill in ${job.typed}`}${job.typed !== 'nothing' && step.fills.length > 1 ? ', and the rest as usual' : ''}. ${step.control.kind === 'enter' ? 'Press Enter' : `Press ${name}`}`];
        try {
          const finding = await job.judge(result);
          if (finding) await this.found(result.page, { ...finding, where: step.where }, steps);
          await this.judge(result.page, result.got.after, result.heard, steps);
        } finally {
          await result.page.close();
        }
      }
    }
  }

  /**
   * Was 1,200 taken as 1200? Compared with what the same step showed for 1200.
   * Refusing it with a message is fine, and so is showing it in any other way.
   */
  async comma(index, { got }, plain) {
    const step = this.trail[index];
    const good = { news: step.news, before: step.before };
    if (!this.wrongNumber(step, good, got)) return null;
    // Before we say so: does 1200 still work in a new window? If not, something else is going on.
    const again = await this.replay(index, plain);
    await again.page.close();
    const now = { news: again.got.news, before: again.got.from.text };
    const wrong = this.wrongNumber(step, now, got);
    return wrong && { kind: 'number', title: `${TYPED} is taken as another number`, detail: `After typing ${AMOUNT} the page shows ${quote(wrong.right)}. After typing ${TYPED} it shows ${quote(wrong.wrong)}. It should mean the same, or be refused with a message.`, about: `number ${step.where} ${step.control.label}` };
  }

  wrongNumber(step, good, got) {
    const [right, wrong] = [good.news, got.news];
    if (!right.length || !wrong.length) return null;
    // Accepted means that the other things we typed arrived on the page too.
    const others = step.fills.filter((f) => typeof f.value === 'string' && f.value !== String(AMOUNT) && f.field.kind !== 'password' && right.some((l) => l.includes(f.value)));
    const accepted = others.length ? others.every((f) => wrong.some((l) => l.includes(f.value))) : wrong.some((l) => numbers(l).length && right.some((r) => shape(r) === shape(l)));
    if (!accepted) return null;
    const [a, b] = [right, wrong].map((lines) => numbers(lines.join('\n')));
    if (!b.length && !a.length) return null;
    const line = (lines, other) => lines.find((l) => numbers(l).length && !other.includes(l)) ?? lines[0];
    const says = { right: line(right, wrong), wrong: line(wrong, right) };
    if (a.includes(AMOUNT)) return b.includes(AMOUNT) ? null : says;
    // The amount itself is not shown, only what was worked out from it. That
    // can be compared when both began on the same page.
    if (good.before !== got.from.text) return null;
    return a.length && JSON.stringify([...a].sort()) !== JSON.stringify([...b].sort()) ? says : null;
  }
}

function links(url, collect) {
  collect({ controls: [{ kind: 'link', label: '', href: url }] });
}
