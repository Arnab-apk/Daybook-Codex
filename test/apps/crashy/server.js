// An app with one of each mistake. /notes puts typed HTML on the page, /totals
// shows NaN without an amount, /old is a dead link and /api/save fails.
import http from 'node:http';
const page = (body) => `<!doctype html><meta name="viewport" content="width=device-width"><title>x</title><nav><a href="/">Home</a> <a href="/notes">Notes</a> <a href="/totals">Totals</a> <a href="/old">Old</a> <a href="/logout">Log out</a> <a href="https://example.com/">Elsewhere</a></nav>${body}`;
const PAGES = {
  '/': page('<h1>Home</h1><div style="width:900px;background:#ddd">wide</div><button onclick="missing.thing()">Refresh list</button><button onclick="fetch(\'/api/save\',{method:\'POST\'}).then(()=>{out.textContent=\'saved\'})">Save</button><p id="out"></p><button onclick="fetch(\'/gone\')">Delete everything</button>'),
  '/notes': page('<h1>Notes</h1><input id="n" placeholder="Note"><button onclick="l.innerHTML+=\'<li>\'+n.value+\'</li>\'">Add note</button><ul id="l"></ul>'),
  '/totals': page('<h1>Totals</h1><form onsubmit="event.preventDefault();t.textContent=\'Half is \'+parseFloat(a.value)/2"><input id="a" type="number" aria-label="Amount"><button>Work it out</button></form><p id="t"></p>'),
  '/logout': page('<h1>You should not be here</h1><script>nowhere()</script>'),
};
const seen = [];
http.createServer((q, s) => {
  seen.push(`${q.method} ${q.url}`);
  if (q.url === '/seen') return s.end(JSON.stringify(seen));
  if (q.url === '/api/save') return s.writeHead(500).end('no');
  const body = PAGES[q.url];
  s.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(body ?? 'Not found');
}).listen(process.env.PORT, () => console.log(`Ready on http://localhost:${process.env.PORT}`));
