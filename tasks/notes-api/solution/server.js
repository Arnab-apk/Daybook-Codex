import { randomUUID } from 'node:crypto';
import http from 'node:http';

const MAX_BODY = 100 * 1024;

class ApiError extends Error {
  constructor(status, code, message, headers = {}) {
    super(message);
    Object.assign(this, { status, code, headers });
  }
}

function send(res, status, data, headers = {}) {
  if (data === undefined) return res.writeHead(status, headers).end();
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ApiError(413, 'too_large', 'The note is too large.', { connection: 'close' });
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ApiError(400, 'bad_json', 'The request is not valid JSON.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ApiError(400, 'bad_json', 'Send a JSON object.');
  return data;
}

function validate(data, { partial }) {
  const out = {};
  if (data.title !== undefined || !partial) {
    if (typeof data.title !== 'string' || !data.title.trim()) throw new ApiError(400, 'bad_title', 'Title must be text.');
    out.title = data.title;
  }
  if (data.body !== undefined) {
    if (typeof data.body !== 'string') throw new ApiError(400, 'bad_body', 'Body must be text.');
    out.body = data.body;
  }
  return out;
}

export function createServer() {
  const notes = new Map();
  const find = (id) => {
    const note = notes.get(id);
    if (!note) throw new ApiError(404, 'not_found', 'No such note.');
    return note;
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const match = url.pathname.match(/^\/notes(?:\/([^/]+))?$/);
    if (!match) throw new ApiError(404, 'not_found', 'No such page.');
    const id = match[1];
    const allow = id ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST'];
    if (!allow.includes(req.method)) throw new ApiError(405, 'method_not_allowed', 'Not allowed here.', { allow: allow.join(', ') });

    if (!id && req.method === 'POST') {
      const note = { body: '', ...validate(await readJson(req), { partial: false }), id: randomUUID() };
      notes.set(note.id, note);
      return send(res, 201, note, { location: `/notes/${note.id}` });
    }
    if (!id) {
      const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit'), 10) || 50, 1), 100);
      const all = [...notes.values()];
      const after = url.searchParams.get('after');
      const start = after ? all.findIndex((n) => n.id === after) + 1 : 0;
      const items = all.slice(start, start + limit);
      return send(res, 200, { items, next: start + limit < all.length ? items.at(-1).id : null });
    }
    if (req.method === 'GET') return send(res, 200, find(id));
    if (req.method === 'PATCH') return send(res, 200, Object.assign(find(id), validate(await readJson(req), { partial: true })));
    find(id);
    notes.delete(id);
    return send(res, 204);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      const known = error instanceof ApiError;
      if (!known) console.error(error);
      const { status, code, message, headers } = known ? error : { status: 500, code: 'server_error', message: 'Something went wrong.', headers: {} };
      send(res, status, { error: { code, message } }, headers);
    });
  });
}
