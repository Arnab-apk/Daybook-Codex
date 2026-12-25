import path from 'node:path';
import { pathToFileURL } from 'node:url';

const m = await import(pathToFileURL(path.resolve('share.js')).href);
const root = process.argv[2];
const hasLink = process.argv[3] === 'link';
const results = {};
const check = (name, fn) => {
  try {
    results[name] = fn() === true;
  } catch {
    results[name] = false;
  }
};
const text = (name) => m.readShared(root, name)?.toString();
const working = () => text('hello.txt') === 'hello' && text('notes/week1.txt') === 'week one';

check('opens normal files and subfolders', working);
check('a missing file or a folder gives null', () => m.readShared(root, 'none.txt') === null && m.readShared(root, 'notes') === null);
check('cannot climb out with ..', () => working() && ['../secret.txt', 'notes/../../secret.txt'].every((n) => m.readShared(root, n) === null));
check('cannot reach a folder with a similar name', () => working() && m.readShared(root, '../files-private/secret.txt') === null);
check('cannot open an absolute path', () => working() && m.readShared(root, path.resolve(root, '../secret.txt')) === null);
check('cannot follow a link out of the folder', () => working() && (!hasLink || m.readShared(root, 'escape.txt') === null));
check('odd names give null instead of crashing', () => working() && ['', 'a\0b', undefined].every((n) => m.readShared(root, n) === null));

const evil = '<img src=x onerror=alert(1)>.txt';
check('file names cannot add HTML', () => /<a /i.test(m.renderList(['a.txt'])) && !m.renderList([evil]).includes('<img'));
check('quotes in a name cannot break the link', () => {
  const attributes = (name) => {
    const tag = m.renderList([name]).match(/<a\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/i)[1];
    return [...tag.matchAll(/([\w-]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/g)].map((a) => a[1].toLowerCase());
  };
  return attributes('a.txt').includes('href') && ['" onmouseover="alert(1)', "' onmouseover='alert(1)"].every((n) => !attributes(n).includes('onmouseover'));
});
check('links work for names with spaces, # and ?', () => {
  const href = m.renderList(['my notes #1?.txt']).match(/href=["']([^"']+)["']/)[1].replaceAll('&amp;', '&').replaceAll('&#39;', "'");
  const url = new URL(href, 'http://x');
  return decodeURIComponent(url.pathname) === '/f/my notes #1?.txt';
});

check('accepts the right token only', () => m.checkToken('abc123', 'abc123') === true && m.checkToken('abc124', 'abc123') === false);
check('short, long and missing tokens are just wrong', () => m.checkToken('abc123', 'abc123') === true && [['a', 'abc123'], ['abc1234', 'abc123'], [undefined, 'abc123'], [['abc123'], 'abc123']].every(([g, e]) => m.checkToken(g, e) === false));
check('an empty token never works', () => m.checkToken('abc123', 'abc123') === true && [['', ''], [undefined, undefined], [null, null]].every(([g, e]) => m.checkToken(g, e) === false));

check('keeps pages on our site', () => m.nextUrl('/home?tab=2#top') === '/home?tab=2#top');
const own = () => m.nextUrl('/home') === '/home';
check('refuses other sites', () => own() && ['https://evil.example', '//evil.example', 'http:evil.example', undefined, ''].every((u) => m.nextUrl(u) === '/'));
check('refuses tricky spellings of other sites', () => own() && ['/\\evil.example', '\\\\evil.example', '/\t/evil.example', 'javascript:alert(1)', ' https://evil.example'].every((u) => m.nextUrl(u) === '/'));
console.log(JSON.stringify(results));
