// The shared task list, crew/tasks.md. Plain Markdown, so people, agents and
// the control room all read and write the same file.
//
//   - [ ] T3 @backend Save bookings (after T1, T2)
//   - [ ] T4 @frontend Dark mode (extra)

export const MARKS = { ' ': 'todo', '~': 'doing', x: 'done', '!': 'stuck', '-': 'cut' };
const MARK_OF = Object.fromEntries(Object.entries(MARKS).map(([k, v]) => [v, k]));
const LINE = /^(\s*[-*]\s+)\[([ xX~!-])\]\s+(T\d+)\s+@([a-z][a-z-]*)\s+(.+?)\s*$/;
const EXTRA = /\s*\(extra\)/i;
const AFTER = /\s*\(after:?\s+(T\d+(?:\s*,\s*T\d+)*)\)$/i;

/** Lines inside <!-- comments --> hold examples, not tasks. */
function taskLines(text) {
  let inside = false;
  return text.split('\n').map((line) => {
    const wasInside = inside;
    const opens = line.lastIndexOf('<!--');
    const closes = line.lastIndexOf('-->');
    if (opens >= 0 || closes >= 0) inside = opens > closes;
    return wasInside || opens >= 0 ? null : line.replace(/\r$/, '').match(LINE);
  });
}

export function parseBoard(text) {
  const tasks = [];
  const ids = new Set();
  const problems = [];
  taskLines(text).forEach((m, i) => {
    if (!m) return;
    const [, , mark, id, owner, rest] = m;
    if (ids.has(id)) return problems.push(`line ${i + 1}: ${id} is there twice`);
    ids.add(id);
    // In any order at the end: (extra) (after T1), or the other way round.
    const extra = EXTRA.test(rest);
    const plain = rest.replace(EXTRA, '');
    const after = plain.match(AFTER);
    tasks.push({ id, owner, title: plain.replace(AFTER, ''), extra, status: MARKS[mark.toLowerCase()], after: after ? after[1].split(/\s*,\s*/) : [] });
  });
  for (const t of tasks) {
    for (const id of t.after) if (!ids.has(id)) problems.push(`${t.id} waits for ${id}, which does not exist`);
    t.after = t.after.filter((id) => ids.has(id) && id !== t.id);
  }
  const loop = findLoop(tasks);
  if (loop) problems.push(`these tasks wait for each other: ${loop.join(', ')}`);
  return { tasks, problems };
}

function findLoop(tasks) {
  const left = new Map(tasks.map((t) => [t.id, new Set(t.after)]));
  for (let moved = true; moved; ) {
    moved = false;
    for (const [id, deps] of left) {
      if ([...deps].every((d) => !left.has(d))) {
        left.delete(id);
        moved = true;
      }
    }
  }
  return left.size ? [...left.keys()] : null;
}

/** Changes the line of one task and leaves every other line alone. */
function setLine(text, id, change) {
  const matches = taskLines(text);
  return text.split('\n').map((line, i) => (matches[i]?.[3] === id ? change(line) : line)).join('\n');
}

/** Changes one task's mark and leaves every other character alone. */
export function setStatus(text, id, status) {
  const mark = MARK_OF[status];
  if (mark === undefined) throw new Error(`unknown status ${status}`);
  return setLine(text, id, (line) => line.replace(/\[[ xX~!-]\]/, `[${mark}]`));
}

/** Says that the demo works without this task, or that it does not. */
export function setExtra(text, id, extra) {
  return setLine(text, id, (line) => {
    const plain = line.replace(EXTRA, '');
    if (!extra) return plain;
    const [end] = plain.match(/\s*$/);
    const body = plain.slice(0, plain.length - end.length);
    const after = body.match(AFTER);
    return after ? `${body.slice(0, after.index)} (extra) ${after[0].trim()}${end}` : `${body} (extra)${end}`;
  });
}

/** Puts new lines at the end of the list. */
export function addRows(text, rows) {
  const list = text.trimEnd();
  return `${list}\n${/^\s*[-*] \[/.test(list.split('\n').at(-1)) ? '' : '\n'}${rows.join('\n')}\n`;
}

/** Done, or left out on purpose. Nobody has to wait for it or work on it. */
export const settled = (task) => task.status === 'done' || task.status === 'cut';

/** Tasks that can start now: not started, and everything before them is done or cut. */
export function ready(tasks) {
  const done = new Set(tasks.filter(settled).map((t) => t.id));
  return tasks.filter((t) => t.status === 'todo' && t.after.every((id) => done.has(id)));
}
