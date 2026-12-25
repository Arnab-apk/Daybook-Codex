import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cli } from './helpers/cli.js';
import { fakeGitHub, skillText } from './helpers/fake-github.js';

const FAKE = fileURLToPath(new URL('./helpers/fake-claude.mjs', import.meta.url));

// The real catalog points at the real GitHub, so these tests put copies of the
// same skill names on a fake one and use --source with a repo of their own.
function hubWith(t, files) {
  const hub = fakeGitHub(t);
  hub.repo('acme/kit', files);
  return hub;
}

test('help, version and mistakes', async () => {
  assert.match((await cli(['--help'])).out, /crewdraft "food waste app/);
  assert.match((await cli([])).out, /Usage/);
  assert.equal((await cli(['-v'])).out.trim(), JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
  for (const [args, message] of [
    [['tiktok'], /"tiktok" is not a command/],
    [['my idea', '--nope'], /--nope/],
    [['my idea', '--rounds', '2'], /--rounds must be a whole number from 4 to 20/],
    [['my idea', '--budget', 'lots'], /--budget must be a number/],
    [['my idea', '--model', 'a b; rm'], /--model/],
    [['my idea', '--only', 'magic'], /no tryout for "magic"/],
    [['my idea', '--kind', 'game'], /Unknown kind/],
    [['use'], /Which card/],
    [['check', '--dir', '/nowhere'], /No crew card found/],
  ]) {
    const run = await cli(args);
    assert.equal(run.code, 1, args.join(' '));
    assert.match(run.err, message);
    assert.doesNotMatch(run.err, /\n {4}at /, 'no stack trace for a user mistake');
  }
});

test('a script must agree to spending first', async (t) => {
  const hub = hubWith(t, { 'a/SKILL.md': skillText('dbg', 'debugging help') });
  const run = await cli(['an app idea', '--kind', 'cli', '--stack', 'any', '--source', 'acme/kit', '--dir', path.join(hub.root, 'p')], { env: { CREWDRAFT_AGENT: FAKE, CREWDRAFT_CATALOG: 'none' } });
  assert.equal(run.code, 1);
  assert.match(run.err, /Add --yes to run tryouts \(up to \$5\.00\), or --no-tryouts/);
  assert.equal(existsSync(path.join(hub.root, 'p')), false);
});

test('idea to tested crew, start to finish', async (t) => {
  const hub = hubWith(t, { 'a/SKILL.md': skillText('dbg', 'debugging help'), 'b/SKILL.md': skillText('tests', 'unit tests') });
  const env = { CREWDRAFT_AGENT: FAKE, CREWDRAFT_CATALOG: 'none', FAKE_SOLUTION: fileURLToPath(new URL('../tasks/cart-bug/solution', import.meta.url)) };
  const dir = path.join(hub.root, 'p');
  const args = ['rename my photos', '--kind', 'cli', '--source', 'acme/kit', '--dir', dir, '--yes', '--rounds', '4'];
  const run = await cli(args, { env });
  assert.equal(run.code, 0, run.err);
  assert.match(run.out, /dbg +DRAFTED +passed 80% more checks/);
  assert.match(run.out, /tests +CUT +matching observed scores, 20% more expensive/);
  assert.match(run.out, /then type \/crew-lead/);
  const card = JSON.parse(readFileSync(path.join(dir, 'crew.json')));
  assert.deepEqual(card.picks.map((p) => [p.need, p.verdict, p.skill?.name ?? null]), [['testing', 'cut', null], ['debugging', 'drafted', 'dbg']]);
  assert.equal(existsSync(path.join(dir, '.claude/skills/tests')), false, 'a cut skill is not installed');

  const again = await cli(args, { env });
  assert.equal(again.code, 1);
  assert.match(again.err, /already a crew here/);
});

test('signed out of Claude: clear message, nothing written', async (t) => {
  const hub = hubWith(t, { 'a/SKILL.md': skillText('dbg', 'debugging help') });
  const run = await cli(['rename my photos', '--kind', 'cli', '--source', 'acme/kit', '--dir', path.join(hub.root, 'p'), '--yes'], { env: { CREWDRAFT_AGENT: FAKE, CREWDRAFT_CATALOG: 'none', FAKE_MODE: 'signed-out' } });
  assert.equal(run.code, 1);
  assert.match(run.out, /Not signed in/);
  assert.match(run.out, /No crew was set up/);
  assert.equal(existsSync(path.join(hub.root, 'p')), false);
});

test('names from strangers cannot drive the terminal', async (t) => {
  hubWith(t, { 'a/SKILL.md': skillText('dbg', 'debugging \u001b[2Jhelp\u0007') });
  const run = await cli(['scout', 'rename my photos', '--kind', 'cli', '--source', 'acme/kit'], { env: { CREWDRAFT_CATALOG: 'none' } });
  assert.equal(run.code, 0, run.err);
  assert.ok(!/[\u001b\u0007]/.test(run.out));
});
