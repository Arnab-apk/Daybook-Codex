import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpec, detectKind, mentions, slugify } from '../src/spec.js';

test('a plain idea becomes a web app with the basics', () => {
  const spec = buildSpec('food waste app for hostels');
  assert.equal(spec.kind, 'web');
  assert.equal(spec.stack, 'nextjs-supabase');
  assert.deepEqual(spec.needs, ['ui', 'api', 'data', 'security', 'testing', 'debugging', 'deploy']);
});

test('hints in the idea add needs', () => {
  const spec = buildSpec('marketplace where students sell notes, with AI summaries and live chat');
  for (const need of ['auth', 'payments', 'ai', 'realtime']) assert.ok(spec.needs.includes(need), need);
});

test('short words only match as whole words', () => {
  assert.equal(mentions('a fair trade map', ['ai']), false);
  assert.equal(mentions('an AI trade map', ['ai']), true);
  assert.equal(detectKind('rapid climbing club finder'), 'web');
  assert.equal(detectKind('a CLI for renaming photos'), 'cli');
});

test('a small CLI does not pull in screens or logins', () => {
  assert.deepEqual(buildSpec('a cli that renames photos').needs, ['testing', 'debugging']);
});

test('user choices win over guesses', () => {
  const spec = buildSpec('student portal', { kind: 'api', stack: 'any', extras: [] });
  assert.equal(spec.kind, 'api');
  assert.equal(spec.stack, 'any');
  assert.ok(!spec.needs.includes('auth'));
});

test('bad input gives a helpful error', () => {
  assert.throws(() => buildSpec('  '), /few words/);
  assert.throws(() => buildSpec('an app', { kind: 'game' }), /Unknown kind/);
});

test('names are safe for folders', () => {
  assert.equal(slugify('Café & Hostel: Meals!!'), 'cafe-hostel-meals');
  assert.equal(slugify('हॉस्टल'), 'my-project');
});
