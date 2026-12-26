// What the tester does inside the page. This function is sent to the browser
// as text, so it can use nothing from outside of itself.
function tester() {
  if (window.top !== window || window.__crew) return;
  const TEXT = ['text', 'email', 'password', 'search', 'tel', 'url', 'number'];
  const PICK = ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'];
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const all = (root = document) => {
    const list = [];
    for (const el of root.querySelectorAll('*')) {
      list.push(el);
      if (el.shadowRoot) list.push(...all(el.shadowRoot));
    }
    return list;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return el.checkVisibility ? el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false }) : true;
  };
  const labelOf = (el) => {
    const by = el.getAttribute('aria-labelledby');
    const own = by && by.split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(' ');
    const label = el.labels?.[0];
    const said = label && [...label.childNodes].filter((n) => !(n.nodeType === 1 && (n === el || n.contains(el)))).map((n) => n.textContent).join(' ');
    return clean(el.getAttribute('aria-label') || own || said || el.placeholder || el.name || el.id);
  };
  const kindOf = (el) => {
    const tag = el.localName;
    if (tag === 'textarea') return 'text';
    if (tag === 'select') return 'select';
    if (tag === 'input') {
      const type = (el.type || 'text').toLowerCase();
      if (['submit', 'button', 'image', 'reset'].includes(type)) return type === 'reset' ? null : 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      return TEXT.includes(type) ? type : PICK.includes(type) ? 'pick' : null;
    }
    if (tag === 'button' || el.getAttribute('role') === 'button') return 'button';
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    return null;
  };
  const FIELDS = ['text', 'email', 'password', 'search', 'tel', 'url', 'number', 'pick', 'select', 'checkbox', 'radio'];
  let last = new Map();

  /** Everything a person could use now. The key finds it again after a reload. */
  const controls = () => {
    const seen = {};
    last = new Map();
    const list = [];
    for (const el of all()) {
      const kind = kindOf(el);
      if (!kind || !visible(el) || el.readOnly) continue;
      const label = kind === 'button' ? clean(el.getAttribute('aria-label') || el.innerText || el.value || el.title || el.alt) : kind === 'link' ? clean(el.getAttribute('aria-label') || el.innerText) : labelOf(el);
      const name = `${kind}|${label}`;
      seen[name] = (seen[name] ?? 0) + 1;
      const key = `${name}|${seen[name]}`;
      last.set(key, el);
      list.push({ el, key, kind, label, nth: seen[name], disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true' });
    }
    const fields = list.filter((c) => FIELDS.includes(c.kind) && !c.disabled);
    // Fields of a form with its own button belong to that button, and not to one that stands near.
    const formOf = (e) => e.form ?? e.closest('form');
    const sent = new Set(list.filter((c) => c.kind === 'button').map((c) => formOf(c.el)));
    sent.delete(null);
    const loose = fields.filter((f) => !sent.has(formOf(f.el)));
    // Which fields go with a button: those of its form, or of the smallest box around it that has any.
    // Inside a web component the way up ends at its root, and goes on at the component.
    const around = (n) => n.parentNode ?? n.host ?? null;
    const scope = (el) => {
      const form = formOf(el);
      if (form) return fields.filter((f) => formOf(f.el) === form);
      for (let box = around(el); box; box = around(box)) {
        const mine = loose.filter((f) => box.contains(f.el));
        if (mine.length) return mine;
      }
      return [];
    };
    const out = list.map((c) => {
      const { el, ...rest } = c;
      if (c.kind === 'button') return { ...rest, type: el.type ?? '', form: Boolean(formOf(el)), fields: scope(el).map((f) => f.key) };
      if (c.kind === 'link') return { ...rest, href: el.href, away: el.target === '_blank' || el.hasAttribute('download') };
      return { ...rest, type: el.type ?? '', mode: el.inputMode ?? '', hint: clean([el.name, el.id, el.placeholder, el.autocomplete].join(' ')), value: el.type === 'password' ? '' : String(el.value ?? ''), checked: el.checked === true, group: el.type === 'radio' ? el.name : '', min: el.min ?? '', max: el.max ?? '', most: el.maxLength > 0 ? el.maxLength : 0, options: el.localName === 'select' ? [...el.options].filter((o) => !o.disabled).slice(0, 30).map((o) => (o.value === '' ? '' : clean(o.label))) : [] };
    });
    // A form without a button is sent with Enter.
    for (const form of all().filter((f) => f.localName === 'form' && visible(f))) {
      const mine = fields.filter((f) => formOf(f.el) === form);
      const field = mine.find((f) => TEXT.includes(f.kind));
      if (field && !list.some((c) => c.kind === 'button' && formOf(c.el) === form)) out.push({ key: `enter|${field.label}|1`, kind: 'enter', label: field.label, field: field.key, disabled: false, form: true, fields: mine.map((f) => f.key) });
    }
    // A field on its own, as in many to-do lists, may also wait for Enter.
    for (const f of fields) if (TEXT.includes(f.kind) && f.el.localName !== 'textarea' && !formOf(f.el)) out.push({ key: `enter|${f.label}|${f.nth}`, kind: 'enter', label: f.label, nth: f.nth, field: f.key, disabled: false, form: false, alone: true, fields: [f.key] });
    return out;
  };
  const get = (key) => {
    controls();
    return last.get(key) ?? null;
  };

  const text = () => {
    // Also what stands inside open shadow roots, and in fields that only show a result.
    const extra = all().filter((el) => el.shadowRoot || (el.localName === 'input' && el.readOnly)).map((el) => (el.shadowRoot ? [...el.shadowRoot.children].map((c) => c.innerText ?? '').join('\n') : el.value));
    return [document.body?.innerText ?? '', ...extra].join('\n').slice(0, 60_000);
  };

  window.__crew = {
    controls,
    look: () => ({
      url: location.href,
      title: document.title,
      text: text(),
      html: document.body ? document.body.outerHTML.length : 0,
      print: (() => {
        // A short number for all of the page, to see whether anything changed.
        let n = 0;
        const s = document.documentElement.outerHTML + text() + all().filter((e) => ['input', 'textarea', 'select'].includes(e.localName)).map((e) => e.value + e.checked).join('|');
        for (let i = 0; i < s.length; i++) n = (n * 31 + s.charCodeAt(i)) | 0;
        return n;
      })(),
      things: document.querySelectorAll('canvas,svg,img,video,input,button,iframe').length,
      planted: all().some((el) => el.hasAttribute('data-crewtest')),
      overlay: (() => {
        const el = document.querySelector('vite-error-overlay');
        return el ? clean(el.shadowRoot?.querySelector('.message-body')?.textContent || 'the build failed').slice(0, 300) : '';
      })(),
      broken: [...document.images].filter((i) => i.complete && !i.naturalWidth && i.currentSrc && visible(i)).map((i) => i.currentSrc).slice(0, 5),
      controls: controls(),
    }),
    wide: () => {
      const over = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth ?? 0) - document.documentElement.clientWidth;
      const style = getComputedStyle(document.documentElement).overflowX + getComputedStyle(document.body).overflowX;
      return /hidden|clip/.test(style) ? 0 : over;
    },
    /** Where to press, or null when it is gone. `covered` says that something lies on top. */
    spot: (key) => {
      const el = get(key);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      let hit = document.elementFromPoint(x, y);
      while (hit?.shadowRoot?.elementFromPoint(x, y) && hit.shadowRoot.elementFromPoint(x, y) !== hit) hit = hit.shadowRoot.elementFromPoint(x, y);
      return { x, y, covered: !(hit && (el === hit || el.contains(hit) || hit.contains(el))) };
    },
    press: (key) => get(key)?.click(),
    /** Ready for typing, with what was there selected. */
    focus: (key) => {
      const el = get(key);
      if (!el) return false;
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      el.focus();
      el.select?.();
      return true;
    },
    value: (key) => String(get(key)?.value ?? ''),
    /** For fields where typing is different in every browser: a date, a list, a colour. */
    set: (key, value) => {
      const el = get(key);
      if (!el) return false;
      // Chosen by what it says: the value behind it is often an id that is new each time.
      if (el.localName === 'select') value = [...el.options].find((o) => !o.disabled && o.value !== '' && clean(o.label) === value)?.value ?? value;
      const proto = el.localName === 'select' ? HTMLSelectElement : el.localName === 'textarea' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
      for (const name of ['input', 'change']) el.dispatchEvent(new Event(name, { bubbles: true }));
      return true;
    },
  };
}

export const INPAGE = `(${tester.toString()})()`;
