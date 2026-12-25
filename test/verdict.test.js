import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, pickWinner } from '../src/tryout/verdict.js';

const runs = (scores, costs = scores.map(() => 0.1)) => scores.map((score, i) => ({ score, cost: costs[i] }));
const verdict = (skill, plain) => judge([{ skill, plain }]);

test('a clear gain is drafted', () => {
  const v = verdict(runs([0.9, 0.95, 0.9, 1, 0.95]), runs([0.6, 0.65, 0.7, 0.6, 0.65]));
  assert.equal(v.verdict, 'drafted');
  assert.match(v.reason, /passed 30% more checks/);
});

test('a clear loss is cut', () => {
  assert.equal(verdict(runs([0.5, 0.5, 0.55, 0.5, 0.5]), runs([0.8, 0.8, 0.85, 0.8, 0.8])).verdict, 'cut');
});

test('same results but always dearer is cut, always cheaper is drafted', () => {
  const same = [1, 1, 1, 1, 1];
  const low = runs(same, [0.1, 0.11, 0.1, 0.12, 0.1]);
  const high = runs(same, [0.15, 0.16, 0.14, 0.17, 0.15]);
  const dear = verdict(high, low);
  assert.equal(dear.verdict, 'cut');
  assert.match(dear.reason, /matching observed scores, 4\d% more expensive/);
  assert.equal(verdict(low, high).verdict, 'drafted');
});

test('cheap but inconclusive losses and expensive uncertain gains are not ties', () => {
  const cheap = runs([0, 1, 1, 1, 1]);
  const baseline = runs([1, 1, 1, 1, 1], Array(5).fill(0.2));
  for (const v of [verdict(cheap, baseline), verdict(baseline, cheap)]) {
    assert.equal(v.verdict, 'benched');
    assert.equal(pickWinner([v]), null);
  }
});

test('price breaks only complete per-task ties, independent of run order', () => {
  const plain = runs([1, 1, 0, 1, 1], Array(5).fill(0.2));
  const skill = runs([0, 1, 1, 1, 1]);
  assert.equal(verdict(skill, plain).verdict, 'drafted');
  assert.equal(verdict(runs(Array(5).fill(0.8)), plain).verdict, 'benched');
  assert.equal(verdict(skill.slice(0, 4), plain).verdict, 'benched');
  assert.equal(judge([{ skill, plain }, { skill: [], plain }]).verdict, 'benched');
});

test('overlapping results are benched, not guessed', () => {
  assert.equal(verdict(runs([0.9, 0.6, 0.8, 0.7, 0.9]), runs([0.8, 0.7, 0.9, 0.6, 0.8])).verdict, 'benched');
});

test('identical results are benched', () => {
  assert.equal(verdict(runs([1, 1, 1, 1, 1]), runs([1, 1, 1, 1, 1])).verdict, 'benched');
});

test('too few runs is unsure, however good they look', () => {
  const v = verdict(runs([1, 1, 1]), runs([0, 0, 0]));
  assert.equal(v.verdict, 'unsure');
  assert.match(v.reason, /only 3 runs each/);
  assert.equal(verdict([], []).verdict, 'unsure');
});

test('missing cost data does not break the verdict', () => {
  assert.equal(verdict(runs([1, 1, 1, 1, 1], [0, 0, 0, 0, 0]), runs([1, 1, 1, 1, 1])).verdict, 'benched');
});

test('the same data always gives the same verdict', () => {
  const a = [runs([0.8, 0.7, 0.9, 0.8]), runs([0.7, 0.7, 0.6, 0.8])];
  assert.deepEqual(verdict(...a), verdict(...a));
});

test('a skill that does nothing is rarely drafted', () => {
  // Same source for both sides, so every draft here is a mistake.
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const sample = () => Array.from({ length: 5 }, () => ({ score: Math.round((0.6 + random() * 0.4) * 15) / 15, cost: 0.08 + random() * 0.06 }));
  let wrong = 0;
  for (let i = 0; i < 200; i++) if (['drafted', 'cut'].includes(verdict(sample(), sample()).verdict)) wrong++;
  assert.ok(wrong / 200 < 0.25, `${wrong} of 200 were wrong`);
});

test('the winner is the best result, then the cheapest', () => {
  const list = [
    { name: 'a', verdict: 'drafted', scoreGap: 0.1, costGap: 0.2 },
    { name: 'b', verdict: 'drafted', scoreGap: 0.2, costGap: 0.5 },
    { name: 'c', verdict: 'cut', scoreGap: 0.9, costGap: 0 },
  ];
  assert.equal(pickWinner(list).name, 'b');
  assert.equal(pickWinner(list.slice(2)), null);
});
