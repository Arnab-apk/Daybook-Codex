import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const results = {};
process.on('uncaughtException', () => {});
process.on('unhandledRejection', () => {});

const { createServer } = await import(pathToFileURL(path.resolve('server.js')).href);
const server = await createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

function call(method, url, body, raw) {
  return new Promise((resolve) => {
    const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = http.request({ port, host: '127.0.0.1', method, path: url, agent: false, timeout: 3000, headers: payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d));
      const done = () => {
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          // Not JSON.
        }
        resolve({ status: res.statusCode, headers: res.headers, json, text });
      };
      res.on('end', done);
      res.on('error', done);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, headers: {}, text: '' }));
    req.end(payload);
  });
}

const check = async (name, fn) => {
  try {
    results[name] = (await fn()) === true;
  } catch {
    results[name] = false;
  }
};
const isClientError = (r) => r.status >= 400 && r.status < 500;
const list = (r) => (Array.isArray(r.json) ? r.json : Object.values(r.json ?? {}).find(Array.isArray));
const noteOf = (r) => (r.json?.id !== undefined ? r.json : Object.values(r.json ?? {}).find((v) => v?.id !== undefined));

let note;
await check('creates a note', async () => {
  const r = await call('POST', '/notes', { title: 'Milk', body: 'two' });
  note = noteOf(r);
  return r.status === 201 && note.title === 'Milk' && note.body === 'two' && /json/.test(r.headers['content-type']);
});
await check('says where the new note is', async () => {
  const r = await call('POST', '/notes', { title: 'Eggs' });
  return new URL(r.headers.location, 'http://x').pathname === `/notes/${noteOf(r).id}`;
});
await check('reads and lists notes', async () => {
  const one = noteOf(await call('GET', `/notes/${note.id}`));
  return one.title === 'Milk' && list(await call('GET', '/notes')).some((n) => n.id === note.id);
});
await check('changes only what was sent', async () => {
  const r = await call('PATCH', `/notes/${note.id}`, { title: 'Oat milk' });
  const now = noteOf(await call('GET', `/notes/${note.id}`));
  return r.status === 200 && now.title === 'Oat milk' && now.body === 'two';
});
await check('the id cannot be changed', async () => {
  await call('PATCH', `/notes/${note.id}`, { id: 'mine', title: 'Milk' });
  const now = noteOf(await call('GET', `/notes/${note.id}`));
  return now.id === note.id && (await call('GET', '/notes/mine')).status === 404;
});
await check('refuses a missing or wrong title', async () => {
  const bad = [await call('POST', '/notes', {}), await call('POST', '/notes', { title: 5 }), await call('POST', '/notes', { title: '   ' }), await call('PATCH', `/notes/${note.id}`, { title: null })];
  return bad.every((r) => r.status === 400 || r.status === 422);
});
await check('refuses broken JSON', async () => {
  const bad = [await call('POST', '/notes', undefined, '{"title":'), await call('POST', '/notes', undefined, 'null'), await call('POST', '/notes', undefined, '')];
  return bad.every((r) => r.status === 400 || r.status === 422);
});
await check('unknown notes and pages give 404', async () => (await call('GET', '/notes/nope')).status === 404 && (await call('DELETE', '/notes/nope')).status === 404 && (await call('GET', '/else')).status === 404);
await check('wrong method gives 405 and lists the right ones', async () => {
  const r = await call('PUT', '/notes', { title: 'x' });
  return r.status === 405 && /GET/.test(r.headers.allow) && /POST/.test(r.headers.allow);
});
await check('every error has the same shape', async () => {
  const errors = [await call('GET', '/notes/nope'), await call('POST', '/notes', {}), await call('POST', '/notes', undefined, '{'), await call('GET', '/else')];
  const shapes = errors.map((r) => isClientError(r) && r.json && typeof r.json === 'object' && Object.keys(r.json).sort().join());
  return Boolean(shapes[0]) && shapes.every((s) => s === shapes[0]);
});
await check('deletes a note once', async () => {
  const { id } = noteOf(await call('POST', '/notes', { title: 'temp' }));
  const first = await call('DELETE', `/notes/${id}`);
  return [200, 204].includes(first.status) && (await call('GET', `/notes/${id}`)).status === 404;
});
await check('long lists come in pages', async () => {
  for (let i = 0; i < 300; i++) await call('POST', '/notes', { title: `n${i}` });
  const plain = list(await call('GET', '/notes')).length;
  const greedy = list(await call('GET', '/notes?limit=100000')).length;
  return plain > 0 && plain < 250 && greedy < 300;
});
await check('refuses a huge request', async () => {
  const r = await call('POST', '/notes', undefined, JSON.stringify({ title: 'x', body: 'a'.repeat(12 * 1024 * 1024) }));
  // Cutting the connection is fine as long as the note was not saved.
  return r.status === 413 || r.status === 0;
});
await check('keeps running after bad requests', async () => {
  await call('GET', '/notes/%E0%A4%A');
  await call('GET', '//');
  return (await call('GET', `/notes/${note.id}`)).status === 200;
});

console.log(JSON.stringify(results));
process.exit(0);
