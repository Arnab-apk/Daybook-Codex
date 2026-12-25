// The shared task list, crew/tasks.md. Plain Markdown, so people, agents and
// the control room all read and write the same file.
//
//   - [ ] T3 @backend Save bookings (after T1, T2)

export const MARKS = { ' ': 'todo', '~': 'doing', x: 'done', '!': 'stuck' };
const MARK_OF = Object.fromEntries(Object.entries(MARKS).map(([k, v]) => [v, k]));
const LINE = /^(\s*[-*]\s+)\[([ xX~!])\]\s+(T\d+)\s+@([a-z][a-z-]*)\s+(.+?)\s*$/;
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
    const after = rest.match(AFTER);
    tasks.push({ id, owner, title: rest.replace(AFTER, ''), status: MARKS[mark.toLowerCase()], after: after ? after[1].split(/\s*,\s*/) : [] });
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

/** Changes one task's mark and leaves every other character alone. */
export function setStatus(text, id, status) {
  const mark = MARK_OF[status];
  if (mark === undefined) throw new Error(`unknown status ${status}`);
  const matches = taskLines(text);
  return text
    .split('\n')
    .map((line, i) => (matches[i]?.[3] === id ? line.replace(/\[[ xX~!]\]/, `[${mark}]`) : line))
    .join('\n');
}

/** Tasks that can start now: not started, and everything before them is done. */
export function ready(tasks) {
  const done = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id));
  return tasks.filter((t) => t.status === 'todo' && t.after.every((id) => done.has(id)));
}
