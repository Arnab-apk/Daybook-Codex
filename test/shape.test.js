import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readMembers, shapeCrew } from '../src/crew/shape.js';
import { planCrew } from '../src/draft.js';
import { draftCrew } from '../src/flow.js';
import { nameCrew, parseCrew, subjectOf, topicsOf } from '../src/names.js';
import { buildSpec } from '../src/spec.js';
import { scriptedCrew } from './helpers/crew.js';

const titles = (idea) => {
  const spec = buildSpec(idea);
  return nameCrew(planCrew(spec, []), spec).map((r) => r.title);
};

test('a crew gets names that fit the idea', () => {
  assert.deepEqual(titles('bus tracker for my college'), ['Live Map', 'Live Feed', 'Tester', 'Shipper']);
  assert.deepEqual(titles('split bills with flatmates over UPI'), ['Bills Screens', 'Payments', 'Tester', 'Shipper']);
  assert.deepEqual(titles('expense splitter for flatmates')[1], 'Money', 'nobody pays inside the app');
  assert.deepEqual(titles('AI notes from lecture recordings'), ['Notes Screens', 'Notes Data', 'Speech', 'Tester', 'Shipper']);
  assert.deepEqual(titles('find a cricket game near me')[0], 'Live Map', 'a match to go to, not a game to build');
  assert.deepEqual(titles('a CLI that tidies my downloads folder'), ['Builder', 'Tester']);
  assert.deepEqual(titles('something new'), ['Frontend', 'Backend', 'Tester', 'Shipper'], 'plain names when nothing fits');
  assert.equal(subjectOf('हिन्दी quiz'), 'Quiz');
  assert.deepEqual(topicsOf('x y z'), []);
});

test('every name can be used in the task list and in a file name', () => {
  for (const idea of ['bus tracker', 'chat app with payments', 'AI voice agent for clinics', 'mobile app for photos', '../../x', 'Müller & Söhne shop', 'a'.repeat(150)]) {
    const spec = buildSpec(idea);
    const crew = nameCrew(planCrew(spec, []), spec);
    assert.equal(new Set(crew.map((r) => r.id)).size, crew.length, idea);
    // A colon in there would make the header of the agent file invalid.
    for (const r of crew) assert.doesNotMatch(r.job, /:|#/);
    for (const r of crew) assert.match(`${r.id} ${r.title}`, /^[a-z][a-z-]{1,23} [\w -]{2,18}$/, idea);
  }
});

test('the list of the lead is read strictly: all of it, or nothing', () => {
  const ok = parseCrew('# Crew\n<!-- - @old (backend) Old: not this one -->\n- @live-map (frontend) Live Map: Shows where every bus is.\n* @gate (backend) Gate: Lets people in. Uses: codes # and `ticks`');
  assert.deepEqual(ok.members.map((m) => [m.id, m.base, m.title]), [['live-map', 'frontend', 'Live Map'], ['gate', 'backend', 'Gate']]);
  assert.equal(ok.members[1].job, 'Lets people in. Uses, codes and ticks', 'safe inside a file header');
  const fancy = parseCrew('- **@cafe-map** (frontend) Café Map: Shows “every” café — with prices… and 🙂 faces');
  assert.deepEqual(fancy.members, [{ id: 'cafe-map', base: 'frontend', title: 'Cafe Map', job: 'Shows every cafe, with prices... and faces' }]);
  for (const bad of ['- @x (boss) Boss: Tells everyone what to do.', '- @a-b (backend) A: Job is here now.\n- @a-b (backend) B: Job is here now.', '- @Live Map: x', '- @a-b (backend) Name\u202e: Something here.', Array.from({ length: 7 }, (_, i) => `- @m${'abcdefg'[i]} (backend) M${i}x: Does something here.`).join('\n')]) {
    assert.deepEqual(parseCrew(bad).members, [], bad);
    assert.ok(parseCrew(bad).problem, bad);
  }
});

const crewOf = (engine) => engine.agents.map((a) => a.title);

test('the lead shapes the crew while it plans, and new members can work at once', async (t) => {
  const plan = async ({ write }) => {
    await write('crew/crew.md', '- @waste-log (frontend) Waste Log: Builds the page where food waste is written down.\n- @kitchen-data (backend) Kitchen Data: Stores what was thrown away, and why.\n- @tester (tester) Tester: Checks that things work by running them. Owns tests and finds the cause of bugs.\n');
    await write('crew/tasks.md', '- [ ] T1 @kitchen-data Table\n- [ ] T2 @waste-log Page (after T1)\n');
    return { kind: 'done', text: 'planned' };
  };
  const { engine, dir, status, turns, read } = await scriptedCrew(t, '', { lead: plan });
  assert.deepEqual(crewOf(engine), ['Lead', 'Frontend', 'Backend', 'Tester', 'Shipper']);
  await engine.plan('log waste');
  assert.deepEqual(crewOf(engine), ['Lead', 'Waste Log', 'Kitchen Data', 'Tester']);
  assert.deepEqual(engine.problems, []);
  assert.ok(engine.agent('lead').feed.some((f) => f.text === 'The crew changed: Waste Log and Kitchen Data joined, Backend and Frontend and Shipper left.'));
  assert.equal(engine.agent('waste-log').base, 'frontend');
  assert.match(await read('.claude/agents/crew-waste-log.md'), /^---\nname: crew-waste-log\n[\s\S]*color: red\n---\n\nYou are the Waste Log member/);
  assert.match(await read('.claude/skills/crew-lead/SKILL.md'), /`crew-kitchen-data`/);
  await engine.start('T1');
  await engine.start('T2');
  assert.deepEqual([status('T1'), status('T2')], ['done', 'done']);
  assert.deepEqual(turns.map((x) => x.who), ['lead', 'kitchen-data', 'waste-log']);
  assert.equal(existsSync(path.join(dir, '.claude/agents/crew-frontend.md')), false);
});

test('nobody who worked, has a task or was changed by you is sent away', async (t) => {
  let first = true;
  const plan = async ({ write }) => {
    if (first) return { kind: 'done', text: 'ok' };
    await write('crew/crew.md', '- @live-map (frontend) Live Map: Shows where every bus is right now.\n- @tester (tester) Test Pilot: Tries everything out.\n');
    return { kind: 'done', text: 'ok' };
  };
  const { engine, dir, put } = await scriptedCrew(t, '- [ ] T1 @backend Table\n- [ ] T2 @shipper Ship', { lead: plan });
  await engine.start('T1');
  await put('.claude/agents/crew-frontend.md', `${await readFile(path.join(dir, '.claude/agents/crew-frontend.md'), 'utf8')}\nMy own rule.\n`);
  first = false;
  await engine.plan('');
  assert.deepEqual(crewOf(engine), ['Lead', 'Live Map', 'Test Pilot', 'Backend', 'Frontend', 'Shipper']);
  assert.match(await readFile(path.join(dir, '.claude/agents/crew-frontend.md'), 'utf8'), /My own rule/);
});

test('a list that makes no sense changes nothing and says why', async (t) => {
  const { engine } = await scriptedCrew(t, '', { lead: async ({ write }) => write('crew/crew.md', '- @x (king) King: Rules over everyone here.') });
  const before = crewOf(engine);
  await engine.plan('');
  assert.deepEqual(crewOf(engine), before);
  assert.ok(engine.agent('lead').feed.some((f) => /stays as it is, because this line does not fit|unknown kind of work: king/.test(f.text)));
});

test('a new crew in the same folder replaces the one from before', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crewdraft-shape-'));
  const old = process.env.CREWDRAFT_CACHE;
  process.env.CREWDRAFT_CACHE = path.join(dir, 'cache');
  t.after(async () => {
    old === undefined ? delete process.env.CREWDRAFT_CACHE : (process.env.CREWDRAFT_CACHE = old);
    await rm(dir, { recursive: true, force: true });
  });
  await draftCrew(dir, buildSpec('bus tracker for my college'), []);
  assert.deepEqual((await readMembers(dir)).map((m) => m.id), ['live-feed', 'live-map', 'shipper', 'tester']);
  await writeFile(path.join(dir, '.claude/agents/crew-mine.md'), '---\nname: crew-mine\ndescription: Mine\n---\nHello');
  await assert.rejects(draftCrew(dir, buildSpec('chat app for clubs'), []), /already here/);
  await draftCrew(dir, buildSpec('chat app for clubs'), [], { force: true });
  assert.match(await readFile(path.join(dir, 'crew/crew.md'), 'utf8'), /^- @chat \(frontend\) Chat: /m);
  assert.deepEqual((await shapeCrew(dir)).joined, [], 'the list and the agents say the same');
  assert.deepEqual((await readMembers(dir)).map((m) => m.id), ['chat-data', 'chat', 'mine', 'shipper', 'tester']);
});
