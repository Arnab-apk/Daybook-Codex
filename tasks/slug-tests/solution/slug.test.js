import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSlug } from './slug.js';

test('lower case, no accents, single dashes', () => {
  assert.equal(makeSlug('Crème brûlée!'), 'creme-brulee');
  assert.equal(makeSlug('Top 10  &  More'), 'top-10-more');
  assert.equal(makeSlug('snake_case'), 'snake-case');
});

test('no dash at either end', () => {
  assert.equal(makeSlug('  ...Hello...  '), 'hello');
});

test('at most 50 characters and no dash left by the cut', () => {
  assert.equal(makeSlug('a'.repeat(50)), 'a'.repeat(50));
  assert.equal(makeSlug('a'.repeat(80)), 'a'.repeat(50));
  assert.equal(makeSlug(`${'a'.repeat(49)} bcd`), 'a'.repeat(49));
});

test('nothing usable gives untitled', () => {
  assert.equal(makeSlug(''), 'untitled');
  assert.equal(makeSlug('!!!'), 'untitled');
  assert.equal(makeSlug('', ['untitled']), 'untitled-2');
});

test('taken slugs get the next free number', () => {
  assert.equal(makeSlug('Hi', ['hello']), 'hi');
  assert.equal(makeSlug('Hi', ['hi']), 'hi-2');
  assert.equal(makeSlug('Hi', ['hi', 'hi-2', 'hi-3']), 'hi-4');
});

test('the number fits inside the limit', () => {
  const long = 'a'.repeat(50);
  assert.equal(makeSlug(long, [long]), `${'a'.repeat(48)}-2`);
  const dashed = `${'a'.repeat(47)}-bb`;
  assert.equal(makeSlug(dashed, [dashed]), `${'a'.repeat(47)}-2`);
});

test('refuses anything but text', () => {
  for (const bad of [undefined, null, 5, {}]) assert.throws(() => makeSlug(bad), TypeError);
});
