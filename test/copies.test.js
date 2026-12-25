import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { chmod, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Room } from '../src/tui/room.js';
import { gate, scriptedCrew } from './helpers/crew.js';
import { openApp } from './helpers/screen.js';

const TWO = '- [ ] T1 @backend Tables\n- [ ] T2 @frontend Page';
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
const copiesIn = (home) => {
  const root = path.join(home, 'cache/work');
  return existsSync(root) ? readdirSync(root).flatMap((d) => readdirSync(path.join(root, d))) : [];
};

test('without the option, agents work in the project itself', async (t) => {
  const { engine, turns, dir, home } = await scriptedCrew(t, TWO);
  await engine.start('T1');
  assert.equal(turns[0].cwd, dir);
  assert.doesNotMatch(turns[0].prompt, /copy of the project/);
  assert.deepEqual(copiesIn(home), []);
});

test('two tasks at the same time never see each other, and both results arrive', async (t) => {
  const [first, second] = [gate(), gate()];
  const seen = {};
  const { engine, dir, read, status, turns, home } = await scriptedCrew(t, TWO, {
    backend: async ({ write, read: mine, cwd }) => {
      await write('src/app.js', 'one\ntwo\nthree\nfour\nbackend\n');
      await write('src/db.js', 'tables');
      first.open();
      await second.opened;
      seen.backend = [await mine('src/app.js'), existsSync(path.join(cwd, 'src/page.js'))];
    },
    frontend: async ({ write, read: mine, cwd }) => {
      await first.opened;
      await write('src/app.js', 'frontend\ntwo\nthree\nfour\nfive\n');
      await write('src/page.js', 'page');
      second.open();
      seen.frontend = [await mine('src/app.js'), existsSync(path.join(cwd, 'src/db.js'))];
    },
  }, { isolate: true, files: { 'src/app.js': 'one\ntwo\nthree\nfour\nfive\n' } });
  await Promise.all([engine.start('T1'), engine.start('T2')]);
  assert.deepEqual(seen, { backend: ['one\ntwo\nthree\nfour\nbackend\n', false], frontend: ['frontend\ntwo\nthree\nfour\nfive\n', false] });
  assert.equal(new Set([dir, ...turns.map((x) => x.cwd)]).size, 3, 'three different folders');
  assert.equal(await read('src/app.js'), 'frontend\ntwo\nthree\nfour\nbackend\n', 'both edits are in the project');
  assert.equal(await read('src/db.js'), 'tables');
  assert.equal(await read('src/page.js'), 'page');
  assert.deepEqual([status('T1'), status('T2')], ['done', 'done']);
  assert.deepEqual(copiesIn(home), [], 'the copies are gone');
  // Every change is certain, because nobody else could write there.
  assert.ok(engine.changes.every((c) => c.files.every((f) => !f.unsure)));
  assert.deepEqual(engine.changes.map((c) => c.files.map((f) => f.path)).sort(), [['src/app.js', 'src/db.js'], ['src/app.js', 'src/page.js']]);
});

test('nothing is in the project until the task is done, and a waiting task keeps its copy', async (t) => {
  const { engine, dir, read, turns } = await scriptedCrew(t, TWO, {
    backend: async ({ write, prompt }) => {
      if (/blue/.test(prompt)) return write('b.txt', 'blue');
      await write('a.txt', 'half');
      return { kind: 'question', text: 'Which colour?' };
    },
  }, { isolate: true });
  await engine.start('T1');
  assert.equal(engine.agent('backend').ask.kind, 'question');
  assert.ok(!existsSync(path.join(dir, 'a.txt')));
  await engine.message('backend', 'blue');
  assert.equal(turns[1].cwd, turns[0].cwd);
  assert.equal(turns[1].session, turns[0].session ?? 's-backend-1');
  assert.equal(await read('a.txt'), 'half');
  assert.equal(await read('b.txt'), 'blue');
});

test('what you change while an agent works is never overwritten', async (t) => {
  let act;
  const { engine, put, read, status, dir } = await scriptedCrew(t, TWO, { backend: (o) => act(o) }, {
    isolate: true,
    files: { 'same.txt': 'a\nb\nc\n', 'far.txt': '1\n2\n3\n4\n5\n6\n', 'gone.txt': 'x', 'bin.dat': 'a\0b', 'crew/decisions.md': '# Decisions\n' },
  });
  // Different places in one file, a new file, and notes everyone adds to: all kept.
  act = async ({ write }) => {
    await write('far.txt', '1\n2\n3\n4\n5\nagent\n');
    await write('crew/decisions.md', '# Decisions\n- agent: SQLite\n');
    await put('far.txt', 'you\n2\n3\n4\n5\n6\n');
    await put('crew/decisions.md', '# Decisions\n- you: blue\n');
    await put('mine.txt', 'mine');
  };
  await engine.start('T1');
  assert.equal(await read('far.txt'), 'you\n2\n3\n4\n5\nagent\n');
  assert.equal(await read('mine.txt'), 'mine');
  assert.match(await read('crew/decisions.md'), /- you: blue\n/);
  assert.match(await read('crew/decisions.md'), /- agent: SQLite\n/);

  // The same place, a file both made, one you removed, and one that is not text: you decide.
  engine.mark('T1', 'todo');
  act = async ({ write }) => {
    await write('same.txt', 'a\nagent\nc\n');
    await write('new.txt', 'agent');
    await write('gone.txt', 'agent');
    await write('bin.dat', 'agent\0');
    await write('fine.txt', 'fine');
    await put('same.txt', 'a\nyou\nc\n');
    await put('new.txt', 'you');
    await rm(path.join(dir, 'gone.txt'));
    await put('bin.dat', 'you\0');
  };
  await engine.start('T1');
  const { ask } = engine.agent('backend');
  assert.equal(ask.kind, 'clash');
  for (const f of ['same.txt', 'new.txt', 'gone.txt', 'bin.dat']) assert.match(ask.text, new RegExp(f));
  assert.doesNotMatch(ask.text, /fine\.txt/);
  assert.equal(await read('same.txt'), 'a\nyou\nc\n');
  assert.equal(await read('new.txt'), 'you');
  assert.equal(await read('bin.dat'), 'you\0');
  assert.ok(!existsSync(path.join(dir, 'gone.txt')));
  assert.ok(!existsSync(path.join(dir, 'fine.txt')), 'all of it or nothing');
  assert.equal(status('T1'), 'stuck', 'it stays visible');
});

test('after a clash the agent merges both in its copy, and only with your yes', async (t) => {
  let turn = 0;
  const { engine, put, read, turns, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write, read: mine, prompt }) => {
      turn++;
      if (turn === 1) {
        await write('same.txt', 'a\nagent\nc\n');
        return put('same.txt', 'a\nyou\nc\n');
      }
      assert.match(prompt, /- same\.txt/);
      const text = await mine('same.txt');
      assert.match(text, /<<<<<<< this task\nagent\n=======\nyou\n>>>>>>> the project now/);
      // First it forgets to remove the marks.
      if (turn === 3) await write('same.txt', 'a\nyou and agent\nc\n');
    },
  }, { isolate: true, files: { 'same.txt': 'a\nb\nc\n' } });
  await engine.start('T1');
  assert.equal(turns.length, 1, 'nothing is spent before you say yes');
  await engine.approve('backend');
  assert.equal(engine.agent('backend').ask.kind, 'clash', 'marks never reach the project');
  assert.equal(await read('same.txt'), 'a\nyou\nc\n');
  await engine.approve('backend');
  assert.equal(await read('same.txt'), 'a\nyou and agent\nc\n');
  assert.equal(status('T1'), 'done');
  assert.ok(turns.every((x) => x.cwd === turns[0].cwd));
});

test('a clash that you solve yourself costs no turn', async (t) => {
  const { engine, put, read, turns, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write }) => {
      await write('same.txt', 'agent\n');
      await put('same.txt', 'you\n');
    },
  }, { isolate: true, files: { 'same.txt': 'b\n' } });
  await engine.start('T1');
  await put('same.txt', 'b\n');
  await engine.approve('backend');
  assert.equal(await read('same.txt'), 'agent\n');
  assert.equal(status('T1'), 'done');
  assert.equal(turns.length, 1);
});

test('unfinished work survives a failure, a stop, a crash and another harness', async (t) => {
  let act = async ({ write }) => {
    await write('half.txt', 'half');
    return { kind: 'failed', text: 'the network went away', session: null };
  };
  const { engine, turns, again, read, status, dir } = await scriptedCrew(t, TWO, { backend: (o) => act(o) }, { isolate: true });
  await engine.start('T1');
  const { copy } = engine.agent('backend');
  assert.equal(await readFile(path.join(copy.dir, 'half.txt'), 'utf8'), 'half');
  assert.equal(status('T1'), 'stuck');

  // A crash: no goodbye, only what was already written down.
  act = () => new Promise(() => {});
  engine.approve('backend');
  while (turns.length < 2) await new Promise((r) => setTimeout(r, 10));
  const next = await again({ harness: 'codex' });
  const agent = next.agent('backend');
  assert.equal(agent.copy.dir, copy.dir);
  assert.equal(agent.status, 'waiting');
  assert.equal(next.isolate, true, 'the choice is remembered');
  act = async ({ read: mine, write, harness }) => {
    assert.equal(harness, 'codex');
    await write('half.txt', `${await mine('half.txt')} and the rest`);
  };
  await next.approve('backend');
  assert.equal(await read('half.txt'), 'half and the rest');
  assert.equal(status('T1', next), 'done');
  assert.ok(!existsSync(copy.dir));
  assert.ok(!existsSync(path.join(dir, '.git')), 'no git in a project that had none');
  engine.closed = true;
  engine.agent('backend').status = 'idle';
});

test('a crash in the middle of the first turn loses nothing', async (t) => {
  const reached = gate();
  const { engine, again, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write }) => {
      await write('half.txt', 'half');
      reached.open();
      await new Promise(() => {});
    },
  }, { isolate: true });
  engine.start('T1');
  await reached.opened;
  const next = await again();
  const { copy, ask, task } = next.agent('backend');
  assert.equal(task, 'T1');
  assert.match(ask.text, /safe in its own copy/);
  assert.equal(await readFile(path.join(copy.dir, 'half.txt'), 'utf8'), 'half');
  assert.equal(status('T1', next), 'doing');
  engine.closed = true;
  engine.agent('backend').status = 'idle';
});

test('dropped work is not in the project, can be read, and can be brought back', async (t) => {
  const { engine, read, dir, home, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write }) => {
      await write('idea.txt', 'good after all');
      return { kind: 'quiet', text: 'hm' };
    },
  }, { isolate: true });
  await engine.start('T1');
  await engine.deny('backend');
  assert.equal(status('T1'), 'todo');
  assert.ok(!existsSync(path.join(dir, 'idea.txt')));
  assert.deepEqual(copiesIn(home), []);
  const [change] = engine.changes;
  assert.equal(change.undone, true);
  assert.match(await engine.history.patch(change.from, change.to, ['idea.txt']), /\+good after all/);
  await engine.redo(change);
  assert.equal(await read('idea.txt'), 'good after all');
  await engine.undo(change);
  assert.ok(!existsSync(path.join(dir, 'idea.txt')));
});

test('you are told to bring dropped work back only when that is possible', async (t) => {
  const { engine, read } = await scriptedCrew(t, TWO, {
    backend: async ({ write }) => {
      await write('idea.txt', 'x');
      return { kind: 'quiet', text: 'hm' };
    },
  }, { isolate: true });
  // Removing a folder is slow on Windows.
  const remove = engine.copies.remove.bind(engine.copies);
  engine.copies.remove = async (copy) => {
    await new Promise((r) => setTimeout(r, 300));
    return remove(copy);
  };
  await engine.start('T1');
  const told = new Promise((resolve) => engine.on('change', () => /bring it back/.test(engine.notice?.text) && resolve()));
  engine.deny('backend');
  await told;
  assert.equal(await engine.redo(engine.changes[0]), true, engine.notice.text);
  assert.equal(await read('idea.txt'), 'x');
});

test('accepting an agent that did not say done brings its work in too', async (t) => {
  const { engine, read, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write }) => {
      await write('x.txt', 'x');
      return { kind: 'quiet', text: 'hm' };
    },
  }, { isolate: true });
  await engine.start('T1');
  await engine.approve('backend');
  assert.equal(await read('x.txt'), 'x');
  assert.equal(status('T1'), 'done');
});

test('your own git is left alone, and your unsaved work is part of the copy', async (t) => {
  let act = () => {};
  const { engine, dir, put, read } = await scriptedCrew(t, TWO, { backend: (o) => act(o) }, { isolate: true, files: { '.gitignore': '.env\nsecret/\nCLAUDE.md\n', 'a.txt': 'old\n', 'build/tool.js': 'real source\n' } });
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'start');
  await put('a.txt', 'not committed\n');
  await put('.env', 'KEY=1');
  await put('CLAUDE.md', 'Use tabs.');
  const look = () => [git(dir, 'rev-parse', 'HEAD'), git(dir, 'branch', '--all'), git(dir, 'worktree', 'list'), git(dir, 'stash', 'list'), git(dir, 'diff', '--cached', '--name-only')];
  const before = look();
  act = async ({ cwd, read: mine, write }) => {
    assert.equal(await mine('a.txt'), 'not committed\n');
    assert.equal(await mine('build/tool.js'), 'real source\n', 'a build folder your git keeps is real');
    assert.equal(await mine('CLAUDE.md'), 'Use tabs.', 'instructions come along when git ignores them');
    assert.match(await mine('crew/tasks.md'), /T1 @backend/);
    assert.ok(!existsSync(path.join(cwd, '.env')), 'secrets do not');
    assert.equal(git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD', 'detached');
    // An agent that uses git anyway.
    await write('b.txt', 'b');
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', 'mine');
    git(cwd, 'checkout', '-qb', 'agent-branch');
    await write('build/new.js', 'new');
    await write('.env', 'KEY=agent');
    await write('CLAUDE.md', 'Use spaces.');
    await write('node_modules/x/index.js', 'x');
  };
  await engine.start('T1');
  assert.equal(await read('b.txt'), 'b');
  assert.equal(await read('build/new.js'), 'new');
  assert.equal(await read('a.txt'), 'not committed\n');
  assert.equal(await read('.env'), 'KEY=1');
  assert.equal(await read('CLAUDE.md'), 'Use tabs.');
  assert.ok(!existsSync(path.join(dir, 'node_modules')));
  assert.deepEqual(look(), before);
  const said = engine.agent('backend').feed.find((f) => /Left behind/.test(f.text)).text;
  assert.match(said, /: \.env$/);
});

test('a planted .git file in the copy is not followed', async (t) => {
  const { engine, read, home } = await scriptedCrew(t, TWO, {
    backend: async ({ write, cwd }) => {
      git(home, 'init', '-q', 'evil');
      await writeFile(path.join(home, 'evil/.git/config'), `[core]\n\tfsmonitor = "touch ${path.join(home, 'owned').replaceAll('\\', '/')}"\n[filter "x"]\n\tclean = "touch ${path.join(home, 'owned').replaceAll('\\', '/')}"\n`);
      // On Windows git hides this file, and a hidden file cannot be written over.
      await rm(path.join(cwd, '.git'));
      await writeFile(path.join(cwd, '.git'), `gitdir: ${path.join(home, 'evil/.git')}\n`);
      await write('.gitattributes', '* filter=x\n');
      await write('ok.txt', 'ok');
    },
  }, { isolate: true });
  await engine.start('T1');
  assert.ok(!existsSync(path.join(home, 'owned')));
  assert.equal(await read('ok.txt'), 'ok');
});

test('files in a git repository that the agent made or cloned arrive too', async (t) => {
  const { engine, dir, read, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write, cwd }) => {
      await write('cloned/a.txt', 'a');
      await write('cloned/deep/inner/b.txt', 'b');
      for (const place of ['cloned/deep/inner', 'cloned']) {
        git(path.join(cwd, place), 'init', '-q');
        git(path.join(cwd, place), 'add', '-A');
        git(path.join(cwd, place), 'commit', '-qm', 'template');
      }
      await write('fresh/c.txt', 'c');
      git(path.join(cwd, 'fresh'), 'init', '-q'); // No commit yet, which stops git add.
      await write('node_modules/x/.git/HEAD', 'not ours to touch');
    },
  }, { isolate: true });
  await engine.start('T1');
  assert.equal(engine.agent('backend').ask, null, engine.agent('backend').ask?.text);
  assert.equal(status('T1'), 'done');
  assert.equal(await read('cloned/a.txt'), 'a');
  assert.equal(await read('cloned/deep/inner/b.txt'), 'b');
  assert.equal(await read('fresh/c.txt'), 'c');
  for (const place of ['cloned', 'cloned/deep/inner', 'fresh']) assert.ok(!existsSync(path.join(dir, place, '.git')), place);
  assert.match(engine.agent('backend').feed.map((f) => f.text).join('\n'), /without the git history inside: .*cloned/);
});

test('a project with another repository inside is refused, not copied with holes', async (t) => {
  const { engine, dir, put, turns } = await scriptedCrew(t, TWO, {}, { isolate: true });
  await put('part/a.txt', 'a');
  git(path.join(dir, 'part'), 'init', '-q');
  git(path.join(dir, 'part'), 'add', '-A');
  git(path.join(dir, 'part'), 'commit', '-qm', 'x');
  await engine.start('T1');
  assert.equal(turns.length, 0);
  assert.match(engine.agent('backend').ask.text, /part has a git repository of its own/);
});

test('git commands of the agent cannot hide work or smuggle in ignored files', async (t) => {
  const { engine, read, status } = await scriptedCrew(t, TWO, {
    backend: async ({ write, cwd }) => {
      git(cwd, 'update-index', '--assume-unchanged', 'a.txt');
      git(cwd, 'update-index', '--skip-worktree', 'b.txt');
      git(cwd, 'rm', '-q', '--cached', 'c.txt');
      await write('a.txt', 'new a');
      await write('b.txt', 'new b');
      await write('c.txt', 'new c');
      await write('.env', 'KEY=agent');
      git(cwd, 'add', '-f', '.env');
      await rm(path.join(cwd, 'crew/tasks.md'));
    },
  }, { isolate: true, files: { 'a.txt': 'a', 'b.txt': 'b', 'c.txt': 'c', '.env': 'KEY=1', '.gitignore': '.env\n' } });
  await engine.start('T1');
  assert.equal(status('T1'), 'done', engine.agent('backend').ask?.text);
  assert.deepEqual([await read('a.txt'), await read('b.txt'), await read('c.txt'), await read('.env')], ['new a', 'new b', 'new c', 'KEY=1']);
  assert.match(await read('crew/tasks.md'), /T1 @backend/);
});

test('without a copy the task does not start, instead of quietly sharing the project', async (t) => {
  const { engine, turns, status } = await scriptedCrew(t, TWO, {}, { isolate: true });
  engine.copies.create = async () => {
    throw new Error('disk full');
  };
  await engine.start('T1');
  assert.equal(turns.length, 0);
  assert.match(engine.agent('backend').ask.text, /disk full/);
  assert.equal(status('T1'), 'stuck');
});

test('odd files: links, new folders in place of files, spaces, line endings and other alphabets', async (t) => {
  const { engine, dir, read, put } = await scriptedCrew(t, TWO, {
    backend: async ({ write, cwd }) => {
      await rm(path.join(cwd, 'thing'));
      await write('thing/inside.txt', 'in');
      await write('a b/ñandú 日本.txt', 'x');
      await write('win.txt', 'one\r\ntwo\r\nagent\r\n');
      await writeFile(path.join(cwd, 'latin.txt'), Buffer.from([0x61, 0xe9, 0x0a]));
      await write('empty.txt', '');
      if (process.platform !== 'win32') {
        await chmod(path.join(cwd, 'run.sh'), 0o755);
        await symlink('win.txt', path.join(cwd, 'link'));
      }
      await put('win.txt', 'you\r\ntwo\r\nthree\r\n');
    },
  }, { isolate: true, files: { thing: 'file', 'win.txt': 'one\r\ntwo\r\nthree\r\n', 'run.sh': 'echo' } });
  await engine.start('T1');
  assert.equal(engine.agent('backend').ask, null, engine.agent('backend').ask?.text);
  assert.equal(await read('thing/inside.txt'), 'in');
  assert.equal(await read('a b/ñandú 日本.txt'), 'x');
  assert.equal(await read('win.txt'), 'you\r\ntwo\r\nagent\r\n');
  assert.deepEqual([...(await readFile(path.join(dir, 'latin.txt')))], [0x61, 0xe9, 0x0a]);
  assert.equal(await read('empty.txt'), '');
  if (process.platform === 'win32') return;
  assert.equal(await readlink(path.join(dir, 'link')), 'win.txt');
  assert.equal((await stat(path.join(dir, 'run.sh'))).mode & 0o111, 0o111);
});

test('a file you save while the result is being written is kept', async (t) => {
  const { engine, put, read, status } = await scriptedCrew(t, TWO, { backend: async ({ write }) => write('a.txt', '1\n2\n3\n4\nagent\n') }, { isolate: true, files: { 'a.txt': '1\n2\n3\n4\n5\n' } });
  const { history } = engine;
  const apply = history.apply.bind(history);
  let times = 0;
  history.apply = async (...args) => {
    // Your editor saves after the picture was taken and before anything is written.
    if (!times++) await put('a.txt', '1\n2\nyou\n4\n5\n');
    return apply(...args);
  };
  await engine.start('T1');
  assert.equal(await read('a.txt'), '1\n2\nyou\n4\nagent\n');
  assert.equal(status('T1'), 'done');
  assert.ok(times > 1, 'it looked again');
});

test('a copy that cannot be removed now is removed next time', async (t) => {
  const { engine, home, again } = await scriptedCrew(t, TWO, { backend: async ({ write }) => write('a.txt', 'a') }, { isolate: true });
  const { remove } = engine.copies;
  engine.copies.remove = async () => false;
  await engine.start('T1');
  assert.equal(copiesIn(home).length, 1);
  engine.copies.remove = remove;
  await again();
  for (let i = 0; i < 200 && copiesIn(home).length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(copiesIn(home), []);
});

test('only folders that CrewDraft made are ever removed', async (t) => {
  const { engine, dir, read } = await scriptedCrew(t, TWO, {}, { files: { 'a.txt': 'a' } });
  await engine.copies.remove({ dir });
  await engine.copies.remove({ dir: path.join(engine.copies.root, '..') });
  await engine.copies.remove({ dir: path.join(engine.copies.root, 'x/../../..') });
  assert.equal(await read('a.txt'), 'a');
});

test('the lead plans in the project, and a message without a task gets a copy too', async (t) => {
  const { engine, turns, dir, read } = await scriptedCrew(t, TWO, { frontend: async ({ write }) => write('fix.txt', 'fixed') }, { isolate: true });
  await engine.plan('x');
  assert.equal(turns[0].cwd, dir);
  await engine.message('frontend', 'Fix the button');
  assert.notEqual(turns[1].cwd, dir);
  assert.equal(await read('fix.txt'), 'fixed');
  // The next message starts a new session with notes, because the folder is gone.
  await engine.message('frontend', 'And the link');
  assert.equal(turns[2].session, null);
  assert.match(turns[2].prompt, /And the link[\s\S]*Notes from your last work[\s\S]*Fix the button/);
});

test('switching it on in the middle changes only what starts later', async (t) => {
  let asked = false;
  const { engine, turns, dir } = await scriptedCrew(t, TWO, {
    backend: async () => {
      if (asked) return {};
      asked = true;
      return { kind: 'question', text: 'x?' };
    },
  });
  await engine.start('T1');
  engine.toggleIsolate();
  await engine.message('backend', 'yes');
  assert.equal(turns[1].cwd, dir, 'its session lives in the project');
  await engine.start('T2');
  assert.notEqual(turns[2].cwd, dir);
});

test('on screen: switch it on, solve a clash, drop work and bring it back', async (t) => {
  let act = async ({ write }) => {
    await write('same.txt', 'agent\n');
    await put('same.txt', 'you\n');
  };
  const { engine, put, read, dir } = await scriptedCrew(t, TWO, { backend: (o) => act(o) }, { files: { 'same.txt': 'b\n' } });
  const { app, type, until } = openApp(t, { width: 120, height: 34, calm: true });
  app.open(new Room(engine, { name: 'x' }));
  await until('T1');
  type('i');
  await until('Each new task now works in its own copy');
  await until(' copies ');
  type('\r');
  await until('is done, but the project changed too');
  await until('same.txt');
  await until('in its own copy');
  engine.agent('backend').askedAt = 0;
  act = async ({ write }) => write('same.txt', 'both\n');
  type('y');
  await until(() => engine.tasks[0].status === 'done');
  assert.equal(await read('same.txt'), 'both\n');

  act = async ({ write }) => {
    await write('idea.txt', 'x');
    return { kind: 'quiet', text: 'hm' };
  };
  engine.mark('T1', 'todo');
  type('\r');
  await until('stopped without saying it is done');
  type('n');
  await until('Press v to look at it or bring it back');
  assert.ok(!existsSync(path.join(dir, 'idea.txt')));
  type('v');
  await until('undone');
  type('u');
  await until('back into your project?');
  type('y');
  await until('Brought back.');
  assert.equal(await read('idea.txt'), 'x');
});
