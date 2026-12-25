import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compact, exportNotes } from '../src/crew/memory.js';

test('a handover keeps the current issue and files without exporting approvals or stale tasks', () => {
  const agent = { id: 'api', task: 'T2', session: 'private-id', allow: ['allow-rule'], feed: [
    { kind: 'text', text: 'old task' }, { kind: 'task', text: 'T2 build' },
    { kind: 'you', text: 'Allowed: npm publish' }, { kind: 'failed', text: 'Bad token=secret123' },
    ...Array(20).fill({ kind: 'tool', text: 'reads app.js' }),
  ] };
  const changes = [{ task: 'T2', agent: 'api', files: [{ path: 'test.js' }, { path: 'notmine', unsure: true }] }];
  const notes = exportNotes({ agents: { api: agent, idle: {} }, changes });
  assert.equal(notes.length, 1);
  assert.match(notes[0].notes, /T2 build.*Bad \[redacted\].*test.js.*reads app.js/s);
  assert.doesNotMatch(JSON.stringify(notes), /secret123|allow-rule|private-id|old task|notmine|npm publish/);
  assert.equal(notes[0].notes.match(/reads/g).length, 1);
});

test('long traces stay bounded and preserve the latest issue', () => {
  const feed = Array.from({ length: 90 }, (_, i) => ({ kind: 'text', text: i + 'x'.repeat(500) }));
  feed.unshift({ kind: 'ask', text: 'tests failing' });
  const s = compact({ feed });
  assert.ok(s.length <= 1600);
  assert.match(s, /tests failing/);
});
