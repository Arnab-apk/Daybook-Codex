import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export function readShared(root, name) {
  if (typeof name !== 'string' || !name || name.includes('\0')) return null;
  try {
    const base = realpathSync(root);
    // Follow links first, then check, so a link cannot lead outside.
    const file = realpathSync(path.resolve(base, name));
    const inside = path.relative(base, file);
    if (!inside || inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) return null;
    return statSync(file).isFile() ? readFileSync(file) : null;
  } catch {
    return null;
  }
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ENTITIES[c]);

export function renderList(names) {
  const items = names.map((name) => {
    const href = `/f/${String(name).split('/').map(encodeURIComponent).join('/')}`;
    return `<li><a href="${escapeHtml(href)}">${escapeHtml(name)}</a></li>`;
  });
  return `<ul>${items.join('')}</ul>`;
}

export function checkToken(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
  const hash = (text) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

export function nextUrl(next) {
  if (typeof next !== 'string' || !next.startsWith('/')) return '/';
  try {
    const home = 'https://site.invalid';
    const url = new URL(next, home);
    if (url.origin !== home) return '/';
    const target = url.pathname + url.search + url.hash;
    // "/.//evil.example" becomes "//evil.example" once tidied up.
    return target.startsWith('//') ? '/' : target;
  } catch {
    return '/';
  }
}
