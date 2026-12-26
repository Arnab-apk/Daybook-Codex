# CrewDraft design

Status: version 0.4 (Levels 1 to 3, with Claude Code, Codex and OpenCode).

## What it is

`crewdraft "your idea"` finds agent skills that fit the idea, makes them
compete on small tasks, and sets up a crew from the winners. Claude Code,
Codex or OpenCode runs each agent.

First users: hackathon builders. They start from an idea, not a repo, and have
no time to compare hundreds of skills.

## Why

Installers match skills to a stack but never ask whether a skill helps.
Benchmark tools answer that, but you must already know which skills to test.
CrewDraft joins the two and ends with a crew you can use.

The rule that shapes everything: **a skill that cannot beat the same agent
without it does not make the team.** Every preloaded skill costs context on every run.

## Goals

- Start from one sentence. No repo needed.
- Explain every pick in plain words.
- Say "we could not tell" when the results are not clear.
- Pin every skill to a commit and a hash.
- Write a crew card (`crew.json`) that rebuilds the same crew elsewhere.

## Non-goals for this version

- Building the app end to end without you. You start the crew and approve what it does.
- A public leaderboard.
- Tryouts on harnesses other than Claude Code and Codex.

## What would make it a failure

- Results that look scientific but are noise.
- Installing something harmful because a card or a repo said so.
- Spending more than the user agreed to.

## Approaches considered

1. **Installer with a safety scan.** Quick to build, but several exist.
2. **Benchmark only.** Useful, but it leaves the user with a table.
3. **Scout, tryout, draft** (chosen). More work, and the tryouts cost tokens,
   but it is the only one that goes from idea to tested crew.

## How it works

| Step | What happens | Costs tokens |
| --- | --- | --- |
| Spec | Rules turn the idea into needs: ui, data, api, testing and so on | No |
| Scout | The catalog is ranked per need. Up to two rivals each | No |
| Safety | Every shortlisted skill is fetched at its pinned commit and scanned | No |
| Tryout | Rivals and plain Claude do the same tasks. Hidden checks score them | Yes |
| Draft | Winners become 2 to 5 agents with shared notes and a crew card | No |

### Fair tryouts

- Both sides get the same prompt, tools, model and starting files. The only
  difference is the skill text, added to the system prompt, which is also how
  Claude Code preloads a skill into a subagent.
- `--restricted` keeps personal settings, plugins and hooks out of both sides.
- Scores are the share of hidden checks passed, not pass or fail. Strong
  models pass most simple tasks, so pass or fail hides small differences.
- A permutation test compares the runs. Price breaks a tie only when both
  sides have matching sets of measured scores, including repeated values and
  the same number of runs, on every task. This describes the sample only.
  An inconclusive quality result alone cannot earn a cheaper skill a place.
- **A comparison stays inside one harness.** Codex runs are compared with plain
  Codex. A saved result belongs to one harness, model, task version, skill and
  cap per run. Runs with other tool limits, another model or another thinking
  effort are never put together: the verdict is then "we cannot tell".
- The starting files are fingerprinted before every run, so both sides begin the
  same.
- **Codex has no shell here either.** Normally it does everything through one, and
  its sandbox still lets it read the whole disk, where the hidden checks are. So
  the session gets only five file tools, which CrewDraft runs itself inside the
  task's folder. This needs an experimental mode of Codex that also leaves out
  personal instructions, plugins and servers. Codex says in its answer whether it
  did so. Version 0.174 ignores the wish without a word, so without that answer
  no prompt is sent. We tested this with 0.180.
- That makes a Codex tryout a bit different from daily work with Codex, which has
  its shell. It is the same difference for both sides, and the same one Claude
  Code has.
- One job is finished before the next starts, so a small budget still gives a
  few clear answers. Within a job the sides take turns.

### Safety

- Code written during a tryout runs under Node's permission model: no reading
  or writing outside its folder, no child processes, and no inherited
  environment variables. Node 22 cannot block network access this way, so this
  is a guard rail and not a full sandbox.
- The agent has no shell during tryouts.
- Built-in checks block clear attacks: hidden Unicode, "ignore previous
  instructions", piping downloads into a shell, sending secrets out, symlinks.
- NVIDIA SkillSpector runs too when it is installed. In static mode it marks
  some well-known official skills as "do not install", so for catalog skills
  its verdict is shown as a warning. For skills added with `--source` it blocks.
- Crew cards come from strangers. They can only name GitHub repos, commits,
  hashes and known roles. No text from a card reaches an agent, not even the
  idea it was made for.
- What this computer remembers about a crew (limit, sessions, trust) is kept in
  the user's cache folder. A file in the project could have been planted.
- Claude Code skips its trust question when another program starts it, so
  CrewDraft asks before opening a crew that was not set up here.
- `y` allows exactly the text on the screen. Commands that do not fit, or whose
  rule could match more than what is shown, must be answered in the session.

### Harnesses

A harness is a tool that runs an agent. Each one is a file in `src/harness`
that exports the same few things: `locate`, `runTurn`, `look`, `sessionArgs`,
`loginArgs` and what it counts in. The engine does not know which one it talks to.

- **Claude Code** runs as `claude -p` with an event stream, one process per turn.
- **Codex** runs as `codex app-server`, the way its editor extension does.
  `codex exec` is simpler, but it cannot ask before a risky step.
- **One turn, one process.** When an agent needs a yes, its turn ends. Your yes
  starts the next turn, and only the exact same action gets through.
- **Skills** stay in `.claude/skills`. Claude Code loads them itself. Codex is
  told to read the same files, so there is one copy to check.
- **Limits** come from each tool's own usage request, which sends no prompt. If
  it does not answer, the screen says so and shows no number.
- **Moving an agent** starts a new session. It gets its task again, plus the
  last steps of the agent before it.

#### OpenCode

One `opencode run --format json` for each turn, with the prompt on its input. Our rules go in through `OPENCODE_CONFIG_CONTENT` as an agent of our own, so a project's settings cannot loosen them and your own providers keep working. When it may not do something, the run ends there and you see it in full. A yes adds exactly that command, but only when the line has one part: OpenCode judges each part of a line alone, so two allowed parts could be combined in another way. Helpers are off, because they would have rules of their own.

It reports tokens and, for some providers, dollars. Tokens count against the token limit and dollars against the dollar limit. We never turn one into the other. Since a key can cost money for each word, agents are never moved there automatically.

#### Levels and speed

The levels come from the programs (`supportedEffortLevels`, `supportedReasoningEfforts` and `variants`), so there is no list of ours to go stale. Speed is output tokens, thinking included, divided by the time from asking to the end of an answer. Time spent in tools is left out. Only totals per model are kept, in the cache folder.

### A crew that changes

Names come first from plain rules over the idea, because that is free and instant. The lead can write another list in `crew/crew.md` while it plans, and CrewDraft makes the agent files from it. A list from a model is input like any other: one format, plain letters, two to six members, all or nothing. Members who worked, have a task or have a file that you changed always stay.

Skills from online are found through the `skills` program of skills.sh, at one version that we read. We send fixed words for the topics we see, never the idea. Installs decide only the order in which we look. Every skill is then pinned and checked like any skill from outside the catalog, and waits for a person to switch it on.

The plan is the first moment when we know what will be built, and nothing has been built yet. So that is when skills are matched again (`src/crew/advice.js`). The words of each open task are compared with what a skill says about itself, and a word counts more when fewer skills have it. Words deep in the text of a skill count little, because long skills mention everything. A skill is suggested only when it says that it is about one of the tasks, and when it fits better than what the agent has. At most two for each agent, and the second must be about another task.

This is a hint about topics, not about quality. It decides what a person looks at, never what an agent uses.

A pinned skill stays at its commit until a person takes a newer one. The new version is checked as if a stranger had written it, also when the old one was hand-picked, and it is not put over a skill that you changed yourself.

Form counts finished tasks for each skill: passed at the first try, later, or lost. The chance to pass starts at one half and moves with each checked task, `(first + 2) / (checked + 4)`, so one lucky task changes little. It moves a suggestion by one point at most, and only after three checked tasks, because an agent's result depends on much more than its skill.

### Talking

We do not record. The words come from the dictation of the computer, which types them like a keyboard, and `term.js` tells them from key presses because whole words arrive at once. They count only in a text field.

- **The bars are real or not there.** On Windows a small PowerShell program reads the peak meter of the usual microphone (`IAudioMeterInformation`), a number that exists while some program listens. It opens no sound itself. Other systems have no such number without recording, so there are no bars.
- **Agents talk with the computer's own voice**: System.Speech, `say` or `espeak-ng`. The speech goes to a temporary file first. We work out its loudness in steps of 50 ms and play it, so the bars fit the sound.
- **What an agent says is data.** It reaches the voice as input, never as part of a command, and without the signs that are orders for `say`. A command that waits for a yes is not read aloud, because a yes needs eyes.
- **It must not talk to itself.** Dictation that still listens hears the agent. While an agent talks, and a moment after, words that arrive at once are left out. It waits while you are speaking or in the middle of a message.

### Keeping part of a plan

The spending limit is about money. A plan has another limit, shared with everything
else you do with it that day. So you can say how much of it stays yours.

- One function, `refusal`, says why no turn can start now. Everything that starts
  a turn asks it: a task, a message, a yes, a repair and the plan.
- Old numbers are not trusted. Nothing starts before the first answer, the numbers
  are read again after each turn, and once more after a reset, because you may
  have used the new window yourself.
- It decides about new turns only. Stopping one half way would waste what it used.
- Moving to the other tool costs another plan, so it needs a yes of its own.

### Undo

Before and after every turn, a git folder in the cache takes a picture of the
project. A change is the difference between the two. When agents work at the
same time, a file belongs to the one that said it edited it. A file nobody
mentioned, such as one written by a command, is shown with "maybe someone else".

### Own copies

Off by default. When on, a task works in a detached worktree of that same
hidden git folder, made from a picture of the project at that moment. We did not
use the project's own git for it: that needs a commit first, leaves out unsaved
work, and an agent could move your branches from there.

- **Bringing work back** compares three pictures: the project when the copy was
  made, the project now, and the copy. The result is worked out in git's object
  store, and only then written, as one patch from the project now to the result.
  Git checks every file against that patch first. If you save a file at that
  moment, it does not fit, nothing is written, and we look again.
- **A clash** (the same lines, a file both made, one side deleted it, or not text)
  writes nothing. With your yes, the newest project is merged into the copy, with
  marks, and the agent sorts it out there. Marks cannot reach the project.
- **Nothing is lost quietly.** The copy is written down before the first turn. It
  is removed only after its work is in the project or in the list of changes.
- **The copy's `.git` file is never followed.** We name both folders on every
  command, because an agent could have replaced it. We also keep our own index,
  so `git add -f`, `git rm --cached` or `--assume-unchanged` in the copy cannot
  bring in ignored files or hide a change.
- **Repositories inside.** Git skips the files of a repository inside another one.
  When an agent clones or starts one in its copy, we move that inner `.git` away,
  so the files do arrive. When the project already has one, there is no copy.
- **Packages come along** as real copies, because an agent may edit them, and links
  to the same file would change yours. They come from the project, or from a shelf
  with those of the last accepted task that changed `package.json` or a lock file.
  They get there by moving a folder, so it costs nothing. The project never gets
  them. What an agent edits inside `node_modules` is not in the list of changes and
  can reach the next copy, so run your own install and tests before you ship.
- `crew/decisions.md` keeps the lines of both sides, since every agent adds to it.
- The lead plans in the project, because the task list is shared. A session belongs
  to its folder, so it ends when the copy goes. The next one gets notes.

### Checks

"DONE" is what an agent says. A check is a command the user chose, and CrewDraft
runs it itself. It runs outside every sandbox, so where it comes from matters more
than anything else here.

- **They follow every change that was asked for**: after a task, and after a
  message that changed a file outside `crew/`. The second has no line in the task
  list, so it can fail and be repaired, but proves nothing about a task.
- **Only the user adds checks**, with a flag or on the screen. The list is kept in
  the cache. Crew cards, `crew/` and `package.json` can only be the source of an
  idea that is shown and not chosen.
- **`npm test` is only a name.** We keep the text of the script behind it, with the
  scripts it starts. When that text changes, it does not run until the user has
  seen the new one. Test files themselves do change, so a pass is evidence and
  not proof.
- **With own copies, what was checked is what arrives.** The newest project goes
  into the copy first, then a picture is taken, then the checks run, and that
  picture is brought in. If the project changed meanwhile, it is done once more.
  After that we bring it in and say that the last changes were not checked.
- **A mark in the task list is not enough.** While an agent works on a task, a
  tick in `crew/tasks.md` does not start the tasks after it.
- **Repairs cost a turn**, so each needs a yes. A number allowed in advance, at
  most 3, counts per task and stops at the limit like any other turn.
- Checks run one at a time, because two test runs often want the same port. They
  get no input, no keys and `CI=1`, and are stopped after 10 minutes with
  everything they started.

### App test

A check is only as good as the tests, and agents write those. The app test looks at
the result the way a person does, and no model has a say in it.

- **No model.** It walks through the app by fixed rules, so it is free, gives the
  same answer twice, and text on a page cannot talk it into anything.
- **Only what is wrong in any app.** A crash or a NaN is a bug everywhere. What the
  app is meant to do we cannot know, so we never say that it is right.
- **Compared with itself.** To see that 1,200 is taken as 1, we do the same steps
  with 1200 and 1,200, each in a new window, and compare what appears. A refusal
  with a message is fine. Before it is reported, 1200 is tried once more.
- **It replays by what people see.** Fields, buttons and choices in a list are found
  by their words, because ids are often new each time.
- **Careful buttons are not pressed.** Delete, pay, send and log out are named in the
  report. This goes by words, so it is a help and no guarantee. That is why we ask
  for test data.
- **The start command is like a check**: only the user chooses it, it is kept in the
  cache, its meaning is kept with it, and it gets no keys. Only addresses on this
  computer are opened.
- **We talk to the browser over a pipe**, so no other program can take it over, and
  there is no package to install. The profile is new each time and removed.
- What comes from the app goes into `crew/bugs.md` as quotes, marked as information.

### Skill duel

A tryout measures a skill on a small known task. A duel does it on the real one,
once. So it can say which work is better, and not which skill is.

- **One difference.** Same words, files, tool, model, effort and cap. The other skill
  is put into the copy before the work begins, and is not counted as work.
- **Agreed before.** Both caps are shown, and both have to fit in the limit.
- **CrewDraft measures, agents do not judge.** Checks first, then bugs in the app
  test, then use, when that differs by more than a tenth. A check whose meaning was changed by one side does not run. With
  nothing to measure, the user chooses.
- **The winner comes in like every task**, checked again with the newest project. The
  loser goes to the list of changes, and can be brought in from there.
- **Only the winner counts in the league**, because the loser's task was not finished
  in the project. What both used is counted.
- If CrewDraft closes in the middle, what both made is kept and the task starts over.

### Hackathon mode

A deadline changes the order and the amount of work. It never changes what agents may do.

- **Extras are marked while planning**, with `(extra)` in the task list, by the lead or by the user. Only those are left out by themselves. What a must waits for counts as a must.
- **Cutting is a mark, not a removal.** `[-]` keeps the task on the list. The line at the bottom stays until the user has looked, and what the user brings back is never cut again by itself. A task that an agent marks or removes is reported in the same way.
- **Nothing that runs is stopped**, not even at the end. Half finished work may be what the user needs, and a stopped turn is paid for.
- **The phases** are shares of the whole time with limits: the last fifth (20 minutes to 3 hours) starts no extras, and the last tenth (10 minutes to 1 hour) starts nothing by itself.
- **The forecast is simple and says so.** The median time of the finished tasks here, one task for each agent and three at a time. The time includes waiting for answers, because that also passes. Before three tasks are done there is no forecast.
- **The clock is the real time.** Agents stop when CrewDraft closes and the clock does not, so after a break it says how long nobody worked. That break does not count as work time.
- **A plan can run out.** The forecast waits for the reset, and a reset after the deadline is named as such. The demo sheet has a version that is made from the task list without a model.
- **The demo sheet costs one turn** of the lead. It starts by itself only when the user started the crew and did not stop it since. A sheet that the user changed is never replaced by the simple one.
- The last test and the sheet follow each other: tasks, app test, repairs that the user wants, sheet.

The idea of phases and a judge's view comes from hackstack, by the same author. Its automatic approvals do not.

### Budget

A stopped turn still has to be paid for. We ask Claude Code to interrupt itself,
over the same line the prompt came in, and it then reports the cost. That also
works on Windows, where a program can only be killed. If it does not answer in 3
seconds it is stopped, and its whole cap is counted. The same goes for a turn that
was running when CrewDraft was killed: it is written down before it begins.

Each run has its own cap, and a new run starts only if its full cap still fits
in the total. Claude Code can pass a cap slightly, so the total is close rather
than exact. Codex reports tokens and no price, so it has its own limit in tokens.
Guessing a price would only look exact.

## Later

- Level 5: public leaderboard from shared results.
- Level 6: community crews.
