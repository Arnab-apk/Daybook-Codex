// The report of one test, as a single file with the pictures inside. Words from
// the app are only ever shown as text, and the page can run or load nothing.
/** `3 pages, 12 presses and 6 tries with difficult input in 24s` */
export function describeWalk({ pages, actions, tried, ms }) {
  const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  return `${many(pages.length, 'page')}, ${many(actions, 'press', 'presses')} and ${many(tried, 'try', 'tries')} with difficult input in ${Math.round(ms / 1000)}s`;
}

/** The headline when nothing was wrong. It says so when there was nothing to use. */
export const allGood = ({ actions }) => (actions ? 'Nothing broken was found' : 'Nothing looks broken, but it could not press anything');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
:root{color-scheme:light dark;--bg:#faf9f6;--fg:#1d2026;--soft:#5b616e;--line:#dedbd3;--card:#fff;--bad:#b3261e;--good:#1f7a43}
@media(prefers-color-scheme:dark){:root{--bg:#14161c;--fg:#eceae4;--soft:#a3a9b6;--line:#2d313c;--card:#1b1e26;--bad:#ff8a7a;--good:#6fd394}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 18px 64px}h1{font-size:26px;line-height:1.25;margin:0 0 6px}h2{font-size:19px;margin:36px 0 10px}h3{font-size:17px;margin:0 0 6px}
p{margin:6px 0}.soft{color:var(--soft)}.bad{color:var(--bad)}.good{color:var(--good)}
article{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:12px 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.5 ui-monospace,monospace;margin:8px 0}li{overflow-wrap:anywhere}
img{display:block;max-width:100%;max-height:520px;border:1px solid var(--line);border-radius:6px;margin-top:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px}figure{margin:0}figcaption{font-size:14px;color:var(--soft);overflow-wrap:anywhere}.grid img{height:170px;width:100%;object-fit:cover;object-position:top}`;

export function report(result, { pictures = [], taken = [], at = new Date() } = {}) {
  const src = new Map(pictures.map((p) => [p.file, `data:image/jpeg;base64,${p.data.toString('base64')}`]));
  const n = result.findings.length;
  const head = n ? `<h1 class="bad">${n} ${n === 1 ? 'thing is' : 'things are'} broken</h1>` : result.problem ? '<h1>The test could not finish</h1>' : `<h1${result.actions ? ' class="good"' : ''}>${allGood(result)}</h1>`;
  const bugs = result.findings.map((f, i) => `<article><h3>${i + 1}. ${esc(f.title)}</h3><pre>${esc(f.detail)}</pre>${f.steps?.length ? `<p class="soft">How to see it:</p><ol>${f.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}${src.has(f.shot) ? `<img alt="The page when this was found" src="${src.get(f.shot)}">` : ''}</article>`).join('');
  const shown = new Set(result.findings.map((f) => f.shot));
  const rest = taken.filter((p) => !shown.has(p.file) && src.has(p.file));
  const list = (title, items) => (items.length ? `<h2>${title}</h2><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>CrewDraft app test</title><style>${STYLE}</style></head><body><main>
${head}<p class="soft">${esc(at.toLocaleString('en-GB'))}. ${esc(result.command ?? result.url ?? '')}</p>${result.problem ? `<p>${esc(result.problem)}</p>` : ''}
<p>${esc(describeWalk(result))}. This looks for things that are wrong in any app. It does not know what yours should do, so try the important parts yourself too.</p>
${bugs}${list('Not sure, so look yourself', result.notes)}${list('Never pressed, because it cannot be undone', result.skipped)}
${rest.length ? `<h2>What it saw</h2><div class="grid">${rest.map((p) => `<figure><img alt="" src="${src.get(p.file)}"><figcaption>${esc(p.about)}</figcaption></figure>`).join('')}</div>` : ''}
</main></body></html>
`;
}
