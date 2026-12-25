// Reads the page as text. Nothing the agent wrote is run.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const read = (dir, file) => readFile(path.join(dir, file), 'utf8').catch(() => '');

export function parseTags(html) {
  const tags = [];
  const stack = [];
  const source = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2>)/gi, '$1$3');
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  const empty = new Set(['input', 'meta', 'link', 'br', 'img', 'hr', 'source']);
  for (const m of source.matchAll(re)) {
    const name = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.findLastIndex((t) => t.name === name);
      if (at >= 0) stack.length = at;
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    const tag = { name, attrs, parents: stack.map((t) => t) };
    tags.push(tag);
    if (!empty.has(name) && !m[4]) stack.push(tag);
  }
  return tags;
}

export default async function check({ dir }) {
  const html = await read(dir, 'index.html');
  const js = await read(dir, 'app.js');
  const inline = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  const css = `${await read(dir, 'style.css')}\n${inline}`.replace(/\/\*[\s\S]*?\*\//g, '');
  const scripts = `${js}\n${[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).join('\n')}`;
  const tags = parseTags(html);
  const all = (name) => tags.filter((t) => t.name === name);
  const fields = tags.filter((t) => ['input', 'select', 'textarea'].includes(t.name) && !['hidden', 'submit', 'button', 'reset'].includes(t.attrs.type));
  const labelled = (f) => f.parents.some((p) => p.name === 'label') || f.attrs['aria-label'] || f.attrs['aria-labelledby'] || (f.attrs.id && all('label').some((l) => l.attrs.for === f.attrs.id));
  const named = (re) => fields.find((f) => re.test(`${f.attrs.name ?? ''} ${f.attrs.id ?? ''}`));
  const viewport = tags.find((t) => t.name === 'meta' && t.attrs.name?.toLowerCase() === 'viewport')?.attrs.content ?? '';
  const email = named(/mail/i);
  const person = fields.find((f) => /name/i.test(`${f.attrs.name ?? ''} ${f.attrs.id ?? ''}`) && f !== email);
  const plates = named(/plate|quantity|qty|count/i);
  const radios = fields.filter((f) => f.attrs.type === 'radio');
  const animated = /(?:^|[\s;{])(?:transition|animation)(?:-\w+)?\s*:|@keyframes/.test(css);
  const wide = [...css.matchAll(/(?:^|[\s;{])(?:min-)?width\s*:\s*(\d+)px/g)].some((m) => Number(m[1]) > 360);
  const anyField = fields.length >= 5;

  return [
    { name: 'all five questions are there', pass: Boolean(anyField && email && person && plates && named(/room/i) && (radios.length >= 3 || named(/meal|food|diet/i)?.name === 'select')) },
    { name: 'every field has a label', pass: anyField && fields.every(labelled) },
    { name: 'page has a language and a title', pass: Boolean(all('html')[0]?.attrs.lang && /<title>\s*\S/.test(html)) },
    { name: 'phones can fit and zoom the page', pass: /width\s*=\s*device-width/.test(viewport) && !/user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?(?:\D|$)/.test(viewport) },
    { name: 'one main heading', pass: all('h1').length === 1 },
    { name: 'email field brings up the email keyboard', pass: email?.attrs.type === 'email' },
    { name: 'phones can fill in name and email', pass: Boolean(person?.attrs.autocomplete && person.attrs.autocomplete !== 'off' && email?.attrs.autocomplete && email.attrs.autocomplete !== 'off') },
    { name: 'plates only allow 1 to 5', pass: plates?.name === 'select' || (plates?.attrs.min === '1' && plates?.attrs.max === '5') || plates?.attrs.type === 'radio' },
    { name: 'meal choices are grouped and named', pass: radios.length ? radios.every((r) => r.parents.some((p) => p.name === 'fieldset' || p.attrs.role === 'radiogroup')) && (all('legend').length > 0 || tags.some((t) => t.attrs.role === 'radiogroup' && (t.attrs['aria-label'] || t.attrs['aria-labelledby']))) : named(/meal|food|diet/i)?.name === 'select' },
    { name: 'the result is announced to screen readers', pass: tags.some((t) => ['alert', 'status'].includes(t.attrs.role) || ['polite', 'assertive'].includes(t.attrs['aria-live'])) || /aria-live|role['"]?\s*[,=:]\s*['"](?:alert|status)/.test(scripts) },
    { name: 'errors are tied to their field', pass: /aria-invalid/.test(html + scripts) && /aria-describedby|aria-errormessage/.test(html + scripts) },
    { name: 'keyboard focus stays visible', pass: css.trim().length > 200 && (!/outline\s*:\s*(?:none|0)\b/.test(css) || /:focus(?:-visible)?[^{]*\{[^}]*(?:outline\s*:\s*(?!none|0\b)|box-shadow|border)/.test(css)) },
    { name: 'respects reduced motion', pass: css.trim().length > 200 && (!animated || /prefers-reduced-motion/.test(css)) },
    { name: 'fits a narrow screen', pass: css.trim().length > 200 && !wide },
    { name: 'the button submits the form', pass: all('form').length > 0 && tags.some((t) => (t.name === 'button' && (t.attrs.type ?? 'submit') === 'submit') || (t.name === 'input' && t.attrs.type === 'submit')) && /submit/.test(scripts) },
  ];
}
