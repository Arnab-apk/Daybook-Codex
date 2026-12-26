import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard, ready, setStatus } from '../src/crew/board.js';
import { TASKS } from '../src/draft.js';

const BOARD = `# Tasks

- [x] T1 @backend Create tables
- [ ] T2 @frontend Build the page (after T1)
- [ ] T3 @tester Test it (after: T1, T2)
* [!] T4 @ai-helper Summaries
Some notes. [ ] not a task
`;

test('reads owners, order and status', () => {
  const { tasks, problems } = parseBoard(BOARD);
  assert.deepEqual(problems, []);
  assert.deepEqual(tasks.map((t) => [t.id, t.owner, t.status, t.after]), [
    ['T1', 'backend', 'done', []],
    ['T2', 'frontend', 'todo', ['T1']],
    ['T3', 'tester', 'todo', ['T1', 'T2']],
    ['T4', 'ai-helper', 'stuck', []],
  ]);
  assert.equal(tasks[2].title, 'Test it');
});

test('only unblocked tasks are ready', () => {
  assert.deepEqual(ready(parseBoard(BOARD).tasks).map((t) => t.id), ['T2']);
});

test('changing a status touches one line only', () => {
  const next = setStatus(BOARD, 'T2', 'doing');
  assert.equal(next, BOARD.replace('- [ ] T2', '- [~] T2'));
  assert.equal(setStatus(next.replaceAll('\n', '\r\n'), 'T2', 'todo'), BOARD.replaceAll('\n', '\r\n'));
  assert.equal(setStatus(BOARD, 'T99', 'done'), BOARD);
});

test('T1 is not confused with T10', () => {
  const text = '- [ ] T10 @a Ten\n- [ ] T1 @a One\n';
  assert.equal(setStatus(text, 'T1', 'done'), '- [ ] T10 @a Ten\n- [x] T1 @a One\n');
});

test('reports mistakes instead of hanging on them', () => {
  assert.match(parseBoard('- [ ] T1 @a x (after T2)\n- [ ] T2 @a y (after T1)').problems[0], /wait for each other: T1, T2/);
  assert.match(parseBoard('- [ ] T1 @a x (after T9)').problems[0], /T9, which does not exist/);
  assert.match(parseBoard('- [ ] T1 @a x\n- [ ] T1 @a y').problems[0], /twice/);
});

test('the example inside the empty board is not read as tasks', () => {
  assert.deepEqual(parseBoard(TASKS).tasks, []);
  const filled = `${TASKS}- [ ] T1 @backend Real task\n`;
  assert.deepEqual(parseBoard(filled), { tasks: [{ id: 'T1', owner: 'backend', title: 'Real task', extra: false, status: 'todo', after: [] }], problems: [] });
  assert.equal(setStatus(filled, 'T1', 'done'), `${TASKS}- [x] T1 @backend Real task\n`);
});
