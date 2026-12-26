<h1 align="center">CrewDraft</h1>

<p align="center"><strong>Test a coding skill before you give it a place on your team.</strong></p>

<p align="center">
  <a href="https://github.com/Arnab-apk/crewdraft/actions/workflows/test.yml"><img alt="Cross-platform tests" src="https://github.com/Arnab-apk/crewdraft/actions/workflows/test.yml/badge.svg?branch=main"></a>
  <a href="https://www.npmjs.com/package/crewdraft"><img alt="CrewDraft on npm" src="https://img.shields.io/badge/npm-crewdraft-CB3837?logo=npm"></a>
  <a href="https://nodejs.org/"><img alt="Requires Node.js 22.13 or newer" src="https://img.shields.io/badge/Node.js-%E2%89%A522.13-417E38?logo=nodedotjs"></a>
  <a href="https://github.com/Arnab-apk/crewdraft/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-465469"></a>
</p>

Give Claude Code or Codex the same task with and without a skill. CrewDraft compares the checks each run passes and what it costs. Then you can assign the selected skills to agents on **Claude Code, Codex or any provider OpenCode knows**, review changes and track token usage in one terminal.

<p align="center"><img src="https://raw.githubusercontent.com/Arnab-apk/crewdraft/bb0e0506a94ba3c90710aab893f2ddc419bd7c05/docs/demo.gif" width="858" alt="CrewDraft demo showing a crew planning work, asking for approval and finishing tasks"></p>

<p align="center"><a href="https://crewdraft.dev"><strong>crewdraft.dev</strong></a>: play the real app in your browser</p>

<p align="center"><a href="#what-it-does">Features</a> · <a href="#install">Install</a> · <a href="#your-first-crew">First crew</a> · <a href="#the-control-room">Controls</a> · <a href="#see-token-usage">Token usage</a> · <a href="#all-options">CLI options</a> · <a href="#money">Costs</a> · <a href="#safety">Safety</a></p>

## What it does

| | |
|---|---|
| **Tests skills** | Runs the same task with and without a skill, and keeps the ones that help |
| **Runs a crew** | Agents work through one task list, each with the skills that won |
| [**Hackathon mode**](#build-it-before-a-hackathon-deadline) (0.6.0) | Set a deadline. Extras go first when time runs out, and you get a demo script and judge questions |
| [**Tests your app**](#test-the-app-in-a-real-browser) (0.5.0) | Opens it in a real browser, uses it like a person who tries everything, and turns what is broken into tasks. No tokens |
| [**Skill duels**](#let-two-skills-compete-on-a-real-task) (0.5.0) | Two agents build the same task with different skills, and the better work stays |
| [**Matches skills to your plan**](#get-better-skills-before-the-work-starts) (0.4.0) | When the plan is ready, it looks for skills that fit those tasks, for new ones online and for newer versions of yours |
| [**Ranks skills while they work**](#see-which-skills-really-help) (0.4.0) | A league table that moves with every finished task, and skills you can swap in the middle of a project |
| [**Fits the crew to your project**](#change-who-is-in-the-crew) (0.4.0) | Agents with names and jobs of their own, like Live Map or Payments, and the lead changes them while it plans |
| [**Works with any provider**](#use-it-without-a-subscription) (0.4.0) | Claude Code, Codex, or OpenCode with an NVIDIA, OpenRouter, Groq or Gemini key, a model on your own computer, or a free one |
| [**Chooses how hard to think**](#save-tokens-without-losing-quality) (0.4.0) | Each model's own levels, its speed on your computer, and `auto` that starts low and goes up when a check fails |
| **Shows usage** | Model, cost, tokens and what is left of your 5-hour and weekly limits |
| **Lets you undo** | Read what each agent changed and take it back |
| [**Runs your checks**](#make-sure-a-task-really-works) (0.3.0) | A task counts as done only when the commands you chose pass |
| [**Keeps agents apart**](#keep-agents-out-of-each-others-way) (0.3.0) | Each task can work in its own copy of the project, with your `node_modules` already there |
| [**Saves plan for you**](#keep-some-of-my-plan-for-myself) (0.3.0) | Stops starting work below the level you choose, and goes on after the reset |
| [**Tests skills on Codex**](#test-skills-on-codex) (0.3.0) | Compares them with plain Codex, with a limit in tokens |

Features with a number need that version or newer. Check yours with `crewdraft --version`. If npm does not have it yet, [install the development version](#install).

## Install

Use [Node.js 22.13+](https://nodejs.org/) and [Git](https://git-scm.com/). Try a simulated crew in your terminal without a model account or API charges.

```bash
npx crewdraft@latest tour
```

To install the CLI globally, run

```bash
npm install -g crewdraft
crewdraft --version
```

Run `crewdraft` to open the app or `crewdraft tour` to repeat the demo. Update with `npm install -g crewdraft@latest` and remove with `npm uninstall -g crewdraft`.

<details>
<summary>Install the development version from GitHub</summary>

This has the newest features. They are tested, but may not be released yet.

```bash
npm install -g github:Arnab-apk/crewdraft
```

</details>

<details>
<summary>Install Git, Node.js and CrewDraft together</summary>

**Windows PowerShell**

```powershell
irm https://raw.githubusercontent.com/Arnab-apk/crewdraft/main/install.ps1 | iex
```

**macOS and Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/Arnab-apk/crewdraft/main/install.sh | sh
```

Review the [PowerShell installer](https://github.com/Arnab-apk/crewdraft/blob/main/install.ps1) or [shell installer](https://github.com/Arnab-apk/crewdraft/blob/main/install.sh) before running it.

</details>

## See what a skill changes

Try a project idea without spending credits or writing files.

```bash
crewdraft scout "food waste tracker for my hostel"
```

The results group suggested skills by job, including screens, APIs and databases. To test just the interface skills, run the next command in an interactive terminal. **Tryouts use your Claude Code plan or credits**, or your Codex plan with `--agent codex`.

```bash
crewdraft tryout "food waste tracker for my hostel" --only ui --rounds 5
```

In the [meal booking task](https://github.com/Arnab-apk/crewdraft/tree/main/tasks/booking-form), each run builds a lunch form. The checker looks for five fields, a mobile email keyboard and a limit of one to five plates. A cheaper skill that misses a check can lose its place. Cost breaks a tie only when the observed scores match on every task.

| What you want to do | What you need |
| --- | --- |
| Take the tour, scout skills or select by match | No model account |
| Compare a skill with a baseline | [Claude Code](https://claude.com/claude-code), or a recent [Codex CLI](https://developers.openai.com/codex/cli) |
| Run a crew and review its work | Claude Code, [Codex CLI](https://developers.openai.com/codex/cli) or [OpenCode](https://opencode.ai) |
| Inspect saved usage and handovers | A local crew record |

## Your first crew

Start in a fresh folder or commit your work first. Agents will edit files in the project.

```bash
crewdraft "food waste tracker for my hostel"
```

**1. Review the shortlist.** Use `crewdraft accounts` to connect your tools if needed. Each suggestion explains why it fits your idea.

| Key | What it does |
| --- | --- |
| `Space` | Take a skill out, or put it back |
| `k` `x` | Change the kind of app, or the stack |
| `1` to `4` | Add or remove logins, payments, AI and live updates |
| `o` | Find more skills online for your project |
| `/` | Search online for words of your own |
| `d` | Skip the tryouts and pick by match. **Free** |
| `Enter` | Test the skills first. **Uses your Claude or Codex plan** |

**2. Run the tryouts, if you want.** You see the limit first and change it with `+` and `-`. `Tab` tests on Codex instead of Claude Code. `Enter` starts. Each skill does the same task as the same agent without it, and hidden checks score the work.

**3. Set up the crew.** `Tab` chooses who runs it. Then choose the folder and press `Enter`. Your own files are never replaced unless you press `Ctrl+F`.

**4. Build.** The control room opens. Press `p`, say what the first version must do, and press `Enter`. When the plan is there, press `a` to start everything.

That is all. The line at the bottom always tells you the next step. Press `q` to stop, and run `crewdraft` in the same folder to carry on.

## The control room

<img src="https://raw.githubusercontent.com/Arnab-apk/crewdraft/bb0e0506a94ba3c90710aab893f2ddc419bd7c05/docs/control-room.png" alt="The control room: agents, tasks and usage on the left, one agent in full on the right, and a question at the bottom">

On the left: your agents, the tasks, and how much of your plans is left. On the right: what the chosen agent is doing. A `?` means someone needs you.

| Key | What it does |
| --- | --- |
| **Run** | |
| `p` | Make or change the plan |
| `a` | Start everything that is ready, and keep going |
| `Enter` | Start only the chosen task |
| `s` `S` | Stop this agent, or all of them |
| **Answer** | |
| `Space` | Go to the next agent that needs you |
| `y` `n` | Allow or refuse what it asks |
| `r` | Run a failed check again, without using your plan |
| `m` | Send a message, also while it works |
| `o` | Open its full session in its own tool, then come back |
| **Look closer** | |
| `b` | Test the app in a real browser, and make tasks from what is broken |
| `h` | Hackathon: set a deadline, see what was left out, get the demo ready |
| `d` | Skill duel: two skills build the chosen task, and the better work stays |
| `w` | Rank the skills live, change who has which, and find new ones |
| `t` | See fresh input, cache reads and writes, output and cache hit rates |
| `v` | See what it changed, and undo it |
| `←` `→` or `1` to `6` | Choose an agent |
| `↑` `↓` | Choose a task |
| `PgUp` `PgDn` | Read back what it did |
| **Set up** | |
| `x` | Choose the tool, the model and its quality |
| `c` | Connect your accounts |
| `k` | Choose checks, like `npm test`, that must pass before a task is done |
| `i` | Give each new task its own copy of the project, or stop that |
| `+` `-` | Raise or lower the spending limit |
| `l` | Keep part of your plan free, and choose when to switch tools |
| `/` | Type a command instead, like `/tell backend use SQLite` |
| `Ctrl+T` | Speak instead of typing, and hear the answer |
| `?` `q` | All keys, or quit |

The mouse works too: click an agent, a task or a key, and scroll to read back. Hold `Shift` to select text.

## How do I...

### Change who is in the crew

The names come from your idea: a bus tracker gets a Live Map, an expense splitter gets Money. When you press `p`, the lead can change the crew to fit your plan. It writes the list in `crew/crew.md`, and CrewDraft makes the agents from it. You can edit that file too, it counts from the next plan on. Two to six members is the range, and more members cost more tokens.

Nobody who has worked or has a task is removed, and a file in `.claude/agents` that you changed is left alone.

### Get better skills before the work starts

Your idea is one line, but the plan says what really has to be built. So when the lead has written the tasks, and before anyone builds, CrewDraft looks again. It costs no tokens and takes about half a minute. You can start with `a` without waiting.

It compares the words of your tasks with each skill's own text, and looks for three things:

- **Skills that fit your tasks**, from the hand-picked list and from online, at most two for each agent. You see which task, and why: "fits T2: maplibre, map".
- **New skills**: people publish more every day, so it looks again once a day while tasks are open.
- **Newer versions** of the skills you use. A `↑` stands next to them. You see how many files changed and where to read them, and `u` puts the new version in.

Press `w` to look. `Space` uses a skill, and it counts from the next task on. Everything goes through the safety check first, and nothing is used before you say so. When nothing fits, it says nothing: more skills are not better, because each one costs tokens on every run.

Matching words is a good hint, not proof. Tryouts and your checks are the proof. To stop looking online, start with `--offline`.

### See which skills really help

Press `w`. Every finished task counts for the skills its agent had:

- **green**: it passed your checks at the first try
- **amber**: it passed after a repair
- **red**: you dropped the task or undid it
- **grey**: there was no check, so it says nothing about quality. Set one with `k`

Go to an agent with `←` `→`. `Space` takes a skill out or puts one in, `o` looks online for the topics of its open tasks, and `/` searches for words of your own. A change counts from the next task on. Skills from outside the catalog are checked first, and files you changed yourself are never overwritten.

After three checked tasks a skill's form also moves it up or down when CrewDraft suggests skills for your next project. This is what happened in your projects, not proof: a task also depends on the model and on the task itself. Tryouts are the fair test. The table stays on your computer.

### Type commands or speak

Press `/` in the control room. A list opens and gets shorter while you type. `Tab` fills in, `Enter` runs. Some examples:

- `/plan a login page` adds to the plan
- `/tell backend use SQLite` sends a message. The start of a name is enough, like `/tell back`
- `/stop tester`, or `/stop all`
- `/budget $5` for Claude Code, `/budget 500k` for Codex
- `/limits 20` keeps 20% of your plan free

### Talk with the crew

Press `Ctrl+T` in any text field to speak. In the control room it opens a message to the chosen agent. An agent that you spoke to answers aloud, and bars show whose voice it is:

```text
● ▄▆▄▃▁▃▅▄▇▁▇▃▄▁▃▄▅▆▅▇▃▅▁▂▃ Speak now. Then press Enter. Esc ends voice typing.
● Lead ▆▅█▄█▇▆▇▁▅▁▄▆▄█▄██▆█▂▆▃▂▅ Esc stops it.
```

`/talk` or `--talk` reads every answer and question aloud, also when you typed. `/talk` again, or `--mute`, makes the crew quiet.

- **Your words:** CrewDraft does not record you. It uses the dictation of your computer. On Windows it opens voice typing for you, which needs the internet and sends your voice to Microsoft. On a Mac, press your dictation key when it asks.
- **Your bars:** they show how loud your microphone really is, which Windows tells without giving the sound away. macOS and Linux do not tell, so there you see bars only when an agent talks.
- **Their voice:** `crewdraft voice`, or `/natural` in the control room, gets a natural voice for the crew: 153 MB, downloaded once, and only after you say yes. It is the same voice on every computer. It is made on yours, so it is free, works offline and sends nothing. The Lead has one voice and the rest of the crew another. `crewdraft voice remove` deletes it.
- **Without that download** they use the voice that comes with your computer. On Linux that needs `espeak-ng`.
- **Nothing happens by ear:** nothing is sent until you press `Enter`, and spoken words can never answer an agent's question. When an agent wants to run something, it says so, and you read it on the screen. While an agent talks, what the microphone hears is left out.

### Use it without a subscription

Press `x`, then `Tab` until you see **OpenCode**. If it is missing, `crewdraft accounts` installs it. It lists its free models right away, and `c` adds a key for any provider it knows, such as NVIDIA, OpenRouter, Groq or Gemini. Models that run on your own computer with Ollama show up too. Press `/` to search the list.

- Keys stay in OpenCode. CrewDraft never sees them.
- **Free models can keep what you send and learn from it.** Which ones do changes, so look at [OpenCode's own list](https://opencode.ai/docs/zen/) first, and do not use them for private code.
- OpenCode has no sandbox. In `auto` it runs tests, scripts and installs for your project by itself, and asks for everything else. To be asked about every command, start with `--permission acceptEdits`.
- Both limits count here: tokens, and dollars when the provider says what it costs. When you see "price not listed", look it up at your provider, because only the token limit protects you then. Agents never move to OpenCode by themselves.
- Smaller models make more mistakes. Choose a check with `k`, so a task only counts when it really works.

Tryouts still need Claude Code or Codex. Without them, skills are picked by match.

### Save tokens without losing quality

Press `x` and choose the quality with `←` `→`. You see the levels that this model really has, as its own program lists them, and how fast it was on your computer in tokens per second. Or start with `crewdraft open --effort auto`.

`auto` picks a level for each task: low for small ones like typos, high for logins, payments and the plan, and medium for the rest. When a task fails your check, the next try goes one level up. So you pay for the strong level only where it is needed. This protects quality as well as your checks do, so set one with `k`.

These help too: checks run on your computer and use no tokens, each agent loads only its own skills, and sessions continue so that most input comes from cache. `t` shows how much.

### Use Codex instead of Claude

Press `x` in the control room. Pick the tool with `Tab` and the model with `↑` `↓`. `Enter` changes this agent, `A` changes everyone. You can mix them, such as Frontend on Claude and Backend on Codex.

<img src="https://raw.githubusercontent.com/Arnab-apk/crewdraft/bb0e0506a94ba3c90710aab893f2ddc419bd7c05/docs/choose.png" alt="Choosing who runs an agent: both tools with their plan, what is left of each limit, and the models">

For a crew you already have: `crewdraft open --agent codex`.

### See how much of my plan is left

It is on the left of the control room, under **USAGE LEFT**: the 5-hour limit and the weekly one. `x` also shows when each resets. `crewdraft accounts` shows both without opening a crew.

### Carry on when a limit runs out

The agent stops and says when the limit resets. You can:

- press `x` and `Enter` to move it to the other tool. It gets the task and a summary of the work so far.
- leave auto on and wait. The crew carries on by itself after the reset, as long as CrewDraft stays open.

### Keep some of my plan for myself

Press `l` and choose how much with `+` and `-`, or start with `crewdraft open --keep 20`. It is off until you set it, and then remembered for this crew.

- When less than that is left of your 5-hour or weekly limit, no new work starts. What is running is finished first, so a little more can be used.
- With auto on, the crew goes on by itself after the reset, as long as CrewDraft stays open.
- `Space` in the same screen, or `--switch`, lets agents move to the other tool instead of waiting, if that one has room. This uses your other plan. It also helps when a limit runs out in the middle of a task.
- It needs a plan that shares its limits. With an API key there is nothing to read, and CrewDraft tells you. Your spending limit still counts then.

### Check or undo what an agent did

Press `v`. Choose a file with `↑` `↓` and go to older changes with `←`. `u` takes the whole change back and puts the task on the list again. Press `u` on an undone change to bring it back. Your own git history is never touched.

<img src="https://raw.githubusercontent.com/Arnab-apk/crewdraft/bb0e0506a94ba3c90710aab893f2ddc419bd7c05/docs/changes.png" alt="The changes screen: files an agent changed, with the lines it added and removed">

### Make sure a task really works

Press `k` in the control room and choose what must pass, such as `npm test`. Or start with `crewdraft open --check "npm test"`. When an agent says it is done, CrewDraft runs your checks itself. Only then the task gets its `✓`.

- They also run after a message that made an agent change files. `n` leaves it as it is.
- When a check fails, the task gets a `×`, you see the last lines of the output, and tasks that depend on it do not start.
- `y` gives the agent one more turn to fix it. `r` runs the check again for free, for when you fixed it yourself.
- To let agents try again without you, press `+` in the same screen or use `--repairs 2`. At most 3 times for each task, and only while a turn still fits in your limit.
- With own copies (`i`), work that failed never reaches your project. Without them, agents share one folder and can break each other's checks. CrewDraft tells you when that could have happened.

Checks run on your computer, outside the agent's sandbox. So nothing is chosen for you: you see what a script runs before you choose it, and if an agent changes that script, CrewDraft asks you first. A project or a crew card cannot add a check. Checks do not get keys or tokens from your environment. If your tests need one, keep it in a `.env` file.

Choose checks once the project has some tests. A passing check is evidence, not proof: it is as good as the tests are, and agents write those too.

### Build it before a hackathon deadline

```bash
crewdraft hackathon "food waste app for hostels" --deadline 6h
```

The deadline can also be a time, like `18:30` or `"tomorrow 9am"`. For a crew you already have, press `h` in the control room or type `/hackathon 6h`.

1. **Say what the demo must show.** The lead plans the thinnest version that does that, and marks everything else as an extra. Press `h` to see both lists. `e` moves a task from one to the other.
2. **Press `a`.** Musts are built first. The countdown is at the top.
3. **When time runs out, extras are left out**, the last ones first, and only those that nobody started. You see which ones and why, and `Space` brings them back. What the demo needs stays, and if that does not fit, CrewDraft tells you and you choose.
4. **Near the end nothing new starts by itself**, and the lead writes `crew/demo.md`: a 3-minute script, what is real and what is not, a plan B, and 10 questions judges may ask. In `h`, `o` opens it and `p` asks you the questions.

Good to know:

- **Your rules stay the same.** Agents ask before risky steps, stop at your limit, and you can undo everything, also in the last minute. So stay close: when an agent waits for you, the clock does not. CrewDraft calls you again after 5 minutes.
- **The crew works only while CrewDraft is open** and the computer is awake. When you come back, it says how long nobody worked.
- **Your plan can run out.** CrewDraft says if it resets before your deadline or after it. `x` moves an agent to another tool.
- The demo sheet takes one turn of the lead. When there is nothing left for that, you get a simple one from the task list, without a model.
- Choose how your app starts with `b`. Then it is tested in a real browser as soon as every task is done, before the sheet is written.
- The forecast starts after three finished tasks. It is a guess from how long those took.
- Check the rules of your event about AI tools, and say openly what they built.

### Test the app in a real browser

Press `b` in the control room and choose how your app starts, such as `npm run dev`. You see what that runs before you choose it. In any other project, without a crew:

```bash
crewdraft test                              # asks how your app starts
crewdraft test --start "npm run dev"
crewdraft test --url http://localhost:3000  # it runs already
```

CrewDraft opens your app in Chrome, Edge, Chromium or Brave, in a window you do not see and with an empty profile. It opens the pages, fills in the forms, presses the buttons (or Enter) and looks at each page as a phone shows it. Then it does the same again with harder input: 1,200 with a comma, HTML in a name, and nothing at all. It takes one or two minutes and **no tokens**, because no model is asked.

It finds what is wrong in any app:

- scripts that crash, and server errors
- dead links, missing files, broken pictures and empty pages
- `NaN`, `undefined` or `[object Object]` on the page
- 1,200 that is taken as 1
- text people type that becomes part of the page as code
- pages that are wider than a phone

You get each bug with the steps to see it and a picture. `f` makes tasks from them, for the agents whose job it is. When every task is done, the test runs again by itself.

- **It does not know what your app should do.** "Nothing broken was found" does not mean that it is right. Use it yourself too.
- **It really uses your app.** What it saves in a database stays there, so use test data and test keys. It never presses buttons like Delete, Pay, Send or Log out, and lists them for you. Buttons with other names are pressed.
- It does not sign in to accounts you have, and it does not test other websites, only what runs on your computer.
- Your app runs outside the agents' sandbox. So you choose the command, CrewDraft asks again when what it runs changes, and a project cannot choose one. The app does not get keys from your environment. If it needs one, keep it in a `.env` file.
- No browser found? Install Chrome, or set `CREWDRAFT_BROWSER` to the program.

### Let two skills compete on a real task

Choose a task with `↑` `↓` and press `d`. Then choose what the second agent uses instead. Both build the same task, with the same tool, model and limit, each in its own copy of the project. Only one skill is different.

**This costs about twice as much for that task**, and more when agents have questions or need repairs. You see the most that both turns can use before you press `Enter`, and nothing starts without it.

When both are finished, CrewDraft compares them in this order:

1. your checks (`k`): who passes more
2. the app test (`b`), if you chose how your app starts: who has fewer bugs
3. who used less, when the difference is more than a tenth. Otherwise nothing changes

With no check and no app test there is nothing to measure. Then you see both side by side and choose, with `v` to read them. The better work goes into your project, and its skill stays with the agent. The other work is under `v`, and nothing is thrown away.

One duel is one try. Luck plays a part, so it tells you which work is better here, not which skill is better everywhere. Tryouts with five rounds are the fair test for that.

### Keep agents out of each other's way

Press `i` in the control room, or start with `crewdraft open --isolate`. From then on each new task works in its own copy of the project. CrewDraft remembers the choice for this crew.

- Nobody sees the work until the task is done. Then it is put into your project.
- What you or another agent changed in the meantime is kept. If both changed the same lines, your project is not touched. The agent has a `?` and you choose: `y` lets it merge both in its copy, `n` drops its work.
- If a task fails, is stopped or CrewDraft closes, the unfinished work stays in the copy. Dropped work stays in the list under `v`, and `u` brings it back.
- A copy starts from your files as they are now, saved in git or not. Files that git ignores, such as `.env`, are not copied in and not brought back.
- Packages in `node_modules` do come along, so agents need not install them again. When a finished task changed them, the next task gets those. They never go into your project, so run `npm install` there yourself. Very large ones (over 60,000 files or 20 seconds) stay behind, and so do Python environments.
- A project with another git repository inside, such as a submodule, cannot be copied. CrewDraft says so and does not start the task.

A copy is a detached git worktree of CrewDraft's own history folder in the cache. Your project gets no branches, no commits and no worktrees, and it does not need git itself.

### Change my mind while it works

Press `m` and type. The agent reads it before it calls the task done. For something urgent, press `s` first, then `m`.

### Decide how much agents may do alone

Start with `crewdraft --permission <mode>`:

| Mode | What it means |
| --- | --- |
| `auto` | Claude Code and Codex review risky steps themselves, and OpenCode follows a short list. What they refuse comes to you. This is the default |
| `acceptEdits` | They edit files alone, and ask you about risky commands |
| `manual` | They ask about every change. Slow, but nothing surprises you |

If something is too broad to allow with `y`, press `o` and answer in the real session.

### Use it in a project I already have

Run `crewdraft` in your project, go through the steps, and type that folder when it asks where to set up. The crew's files go next to your code.

### Find more skills online

It looks by itself when you start a project, and `o` looks again. CrewDraft asks the public directory at [skills.sh](https://skills.sh), through its own `skills` program, for the topics it sees in your idea, in fixed words such as "websocket" or "storefront". Your idea itself is not sent. Skills about something else, like marketing, scraping or one shop system, stay out unless your idea names it. With `/` you search for words of your own, and those are sent. `--offline` turns all of this off.

Each skill is fetched at a fixed commit and goes through the same checks as every skill from outside the catalog. The ones that fail are left out. The rest join the list switched **off**, with the number of installs. Many installs mean that it is popular, not that it is good or safe, so read what you switch on. `Space` puts it in.

### Add my own skills

`crewdraft --source owner/repo` also looks in that GitHub repo. Repeat it for more.

### Share my crew

Commit `crew.json`. It pins every skill to an exact version. Anyone can then run `crewdraft use you/your-repo` and get the same crew.

### See token usage

Run these commands in the crew’s project folder.

```bash
crewdraft tokens analyze --json
crewdraft tokens forecast
crewdraft memory compact
```

Press `t` or run `crewdraft tokens analyze` (alias `crewdraft cache stats`). Add `--json` for the per-agent and per-harness counters. These cover completed crew turns since tracking began. Missing usage is excluded. The hit rate divides cache reads by total input, including new cache writes. It says nothing about the price of a token. Claude dollars and Codex fresh input plus output still have separate limits.

### Hand off a task

Switching tools automatically passes an extract of the current task, the last issue, file paths and recent steps. Each extract is limited to 1,600 characters and uses no model call. Run `crewdraft memory compact` to preview saved active tasks or `crewdraft memory export` for JSON on stdout. Review notes before sharing. They may contain private project details despite basic redaction. They do not carry approval grants or replace the original session.

### Choose a crew budget mode

Try `crewdraft open --mode adaptive --eco-claude haiku`. The default `balanced` keeps the existing turn limit. Choose `eco` to halve the cap and request focused reads and small diffs. When snapshots are available, up to five likely paths come from the Git tree. Choose `performance` to ask for edge cases and verification at the normal cap.

`adaptive` looks at the task title, dependencies and remaining budget. It favors eco for docs or a low balance and performance for complex changes such as migrations. It can shrink the cap to use a remaining balance of at least a quarter turn. Running turns reserve their caps. Usage reports can arrive late, so a turn can overshoot.

Set `--eco-claude` or `--eco-codex` to route new eco sessions to a model you have access to. A pinned model takes priority. These options apply when opening the crew. Provider caching and actual savings depend on your workload.

Run `crewdraft tokens forecast --json` to estimate remaining turns from the last 20 positive spend samples for each harness. Estimates start after three samples and exclude in-flight spend.

### Test skills on Codex

```bash
crewdraft tryout "food waste tracker for my hostel" --only ui --agent codex --plan
```

In the app, press `Tab` before the tryouts start. `--agent codex` also makes Codex run the crew afterwards.

- A skill is compared with plain Codex on the same tasks and starting files. Results from Claude Code and Codex are kept apart and never compared. A skill can win on one and lose on the other.
- Codex reports tokens and no price, so its tryouts have their own limit in tokens: 2 million, and at most 100k for one run. Change it with `--token-budget 500k`. `--budget` stays for Claude Code dollars.
- Codex gets the same five file tools as Claude Code here: read, write, edit, find and search. It has no shell, no web access, and does not read your own Codex instructions, plugins or servers. CrewDraft checks that Codex really did this. An older version that cannot is refused, so update with `npm install -g @openai/codex@latest`.

### Preview a benchmark before spending credits

```bash
crewdraft tryout "food waste tracker for my hostel" --only ui --rounds 5 --plan
```

The preview checks the local results cache and lists the remaining runs for each skill and the baseline. It can fetch and scan skills, but starts no model, even with `--yes`. The full cost assumes every remaining run reaches its cap. A smaller budget can stop a real tryout early.

Add `--json` for a machine-readable plan. Remove `--plan` to run the benchmark with your approval. The JSON results include mean scores, USD cost, duration, measured token totals and missing observations for each side, including cached results. The top-level `spent` covers this invocation only. Under `evidence`, `higher` and `lower` are one-sided permutation p-values for each comparison, without correction for multiple comparisons. Different reported models yield an unsure verdict.

## Without the app

```bash
crewdraft scout "food waste app for hostels"                # only look, free
crewdraft tryout "food waste app for hostels" --only ui,api # only test
crewdraft "food waste app for hostels" --no-tryouts --yes   # pick by match, free
crewdraft use owner/repo                                    # set up someone else's crew
crewdraft check                                             # did any skill change since?
crewdraft accounts                                          # connect, and see what is left
crewdraft voice                                             # a natural voice for the crew
crewdraft test --start "npm run dev"                        # use the app and find bugs, free
```

## All options

| Option | What it does | Default |
| --- | --- | --- |
| `--agent <name>` | `claude`, `codex` or `opencode` runs the crew. The first two also do the tryouts, if there are any | what you chose before. Tryouts: Claude Code |
| `--crew-model <name>` | Model for the crew | the tool's own |
| `--effort <level>` | How hard the model thinks: one of its levels, or `auto` | what the tool picks |
| `--permission <mode>` | `auto`, `acceptEdits` or `manual` | `auto` |
| `--kind <kind>` | `web`, `mobile`, `api` or `cli` | from your idea |
| `--stack <stack>` | `nextjs-supabase`, `react-node`, `expo-supabase`, `node` or `any` | from the kind |
| `--source <repo>` | Also look for skills in this GitHub repo | |
| `--rivals <n>` | Skills competing for each job, 1 to 3 | 2 |
| `--no-tryouts` | Pick by match only | |
| `--only <jobs>` | Test only these, like `ui,api` | all |
| `--rounds <n>` | Runs per skill, 4 to 20. More is surer | 5 |
| `--mode <name>` | Crew budget mode | `balanced` |
| `--check <command>` | A task is only done when this passes. Repeatable | what you chose before |
| `--repairs <n>` | How often an agent may fix a failed check by itself, 0 to 3 | 0, or what you chose before |
| `--keep <percent>` | Keep this much of your 5-hour and weekly limit free, 0 to 90 | 0, or what you chose before |
| `--switch` | Use the other tool instead of waiting. `--no-switch` stops it | off, or what you chose before |
| `--deadline <when>` | For `crewdraft hackathon`: how long, like `6h`, or until when, like `18:30` | asks you |
| `--start <command>` | For `crewdraft test`: how your app starts, like `npm run dev` | asks you |
| `--url <address>` | For `crewdraft test`: an app that runs already on this computer | |
| `--isolate` | Give each task its own copy of the project. `--no-isolate` stops it | what you chose before |
| `--eco-claude <model>`, `--eco-codex <model>` | Model for new eco sessions | |
| `--budget <usd>` | Limit for Claude Code, in dollars | 5 |
| `--token-budget <n>` | Limit for Codex and OpenCode, in tokens, like `500k` | `2M` |
| `--model <name>` | Model for the tryouts | `sonnet`, or the one Codex picks |
| `--parallel <n>` | Tryout runs at the same time, 1 to 8 | 3 |
| `--dir <folder>` | Work in this folder | here |
| `--force` | Replace files that are already there | |
| `--plain` | Plain text, no full-screen app | |
| `--calm` | No animations | |
| `--mute` | No sound when an agent needs you, and no voice | |
| `--offline` | Do not look for new skills or newer versions | |
| `--talk` | The crew reads its answers and questions aloud | only when you spoke to it |
| `-y`, `--yes` | Accept the suggestions, ask nothing | |
| `--json` | Print the result as JSON | |

## What it puts in your project

| File | What it is |
| --- | --- |
| `crew/spec.md` | What you are building. Change it any time |
| `crew/tasks.md` | The task list. You can edit it by hand |
| `crew/decisions.md` | What the agents agreed on |
| `crew/demo.md` | What to show and say at a hackathon, and what judges may ask |
| `crew/bugs.md` | What the app test found, once you make tasks from it |
| `.claude/agents/` | One file per crew member |
| `.claude/skills/` | The skills. Codex reads the same ones |
| `crew.json` | The crew card, for sharing |

Sessions, results, app test pictures and undo history stay on your computer, in `.cache/crewdraft` in your home folder.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `crewdraft` is not recognized | Close the terminal and open a new one |
| PowerShell says running scripts is disabled | Type `crewdraft.cmd` instead, or use Command Prompt |
| Not installed, or not connected | Press `c`, then `Enter` |
| Something could pass your limit | Press `+` |
| A task has a `×` | Go to its agent with `Space`. `y` lets it fix the problem, `r` checks again |
| An agent goes the wrong way | Press `s`, then `m` and tell it. Or `v` and `u` to take it back |
| Undo is refused | The files changed again since. Undo the newer change first |
| Strange symbols or a broken layout | On Windows, use Windows Terminal. `--plain` works everywhere |
| Your Claude Code is too old | Run `claude update` |

Still stuck? [Open an issue](https://github.com/Arnab-apk/crewdraft/issues) and say what you did and what you saw.

## How far to trust the results

For a tested job, CrewDraft drafts a skill when it reliably passes more checks or costs less with matching scores. An inconclusive result keeps it on the bench.

- "We cannot tell" is a real answer. It shows up as **BENCHED** or **UNSURE**.
- We measured the verdict on 2,000 made-up tryouts with five runs a side. A skill that changes nothing still gets drafted by luck about 8% of the time. A true 30-point gain is found about 92% of the time, a 20-point gain about 61%. Use `--rounds 10` for a closer look.
- There is one task per job so far: design, database, API, security, bug fixing and testing. A skill can be great at something we do not test. Skills for other jobs are picked by match and marked **not tested**.
- Results depend on the model. CrewDraft remembers them for 30 days and never mixes models.
- A result is about the tool it was measured on. A skill that helps Claude may help Codex less, or more.

## Money

- Free: the tour, finding skills, setting up a crew, testing your app, and looking at your limits.
- A skill duel is two turns instead of one, so about twice the cost for that task. You see the most it can use and agree first.
- Uses your plan or credits: tryouts, and everything agents do. Nothing starts until you agree, and scripts have to pass `--yes`.
- Claude Code reports dollars and Codex reports tokens, so each has its own limit: $5 and 2 million tokens to begin with. The Codex budget counts fresh input and output. The usage report also shows cache reads.
- A turn you stop counts for what it used. If a turn crashes without saying what it used, its whole cap is counted, so the limit stays on the safe side.
- A turn starts only if its own cap still fits in your limit. A cap can be passed by a little, so treat the limit as close, not exact.
- Dollars are Claude Code's own estimates. What you pay depends on your plan.

## Safety

- Skills are fetched at a fixed commit and checked against a fingerprint.
- CrewDraft blocks hidden characters, "ignore your instructions", disguised code and key theft. Skills from outside the catalog are also blocked if they run commands on load, add hooks or approve themselves.
- If [SkillSpector](https://github.com/NVIDIA/SkillSpector) is installed, it gives a second opinion.
- During tryouts the agent has no shell and no web access, on Claude Code and on Codex. The code it writes runs in a locked-down Node process that cannot read your files, start programs or see your keys. Node 22 cannot block the network there.
- The crew works in your project. `y` allows exactly the action you see and nothing more. Codex also stays in its sandbox: it writes in the project folder only and has no network. A step that needs more is reviewed first.
- OpenCode has no sandbox. Commands it runs can do what you can do, so CrewDraft allows only a short list of them without asking.
- The app test runs the start command that you chose, on your computer and outside any sandbox. It asks again when what it runs changes, uses an empty browser profile, and only opens addresses on your own computer.
- The natural voice is downloaded only after you say yes, at fixed versions, and a file is only kept when its fingerprint is the one CrewDraft knows. After that it works without internet.
- You sign in on each tool's own page, or give your key to the tool itself. CrewDraft never sees a password or a key.
- To undo changes, CrewDraft keeps copies of your project's files in its cache folder on your computer. It leaves out `.env` files and everything in `.gitignore`.

No scanner catches everything. Read what you install.

## Current limits

- Tryouts run on Claude Code and Codex only.
- Agents share one folder unless you turn on own copies with `i`. Even then, two results can fit together line by line and still not work together, so check the project as a whole.
- The app test is for web apps. It does not test phone apps, command line tools or what is behind a login with your own account.
- No public results table yet. Yours stays on your computer.
- Agents stop when you quit. They do not run in the background.

## Credits

The natural voice is [Pocket TTS](https://huggingface.co/kyutai/pocket-tts) by Kyutai, in the [ONNX version](https://huggingface.co/KevinAHM/pocket-tts-onnx) by KevinAHM, both [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Lead is the voice of Alba MacKenna from [kyutai/tts-voices](https://huggingface.co/kyutai/tts-voices) (CC BY 4.0). The rest of the crew is Bill Boerst, a reader of LibriVox, from Voice-Zero (CC0). It runs on [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT). None of this is in the npm package: it is downloaded when you ask for it.

## Help out

Contribute a skill or tryout task using the [contributor guide](https://github.com/Arnab-apk/crewdraft/blob/main/CONTRIBUTING.md). Read the [design notes](https://github.com/Arnab-apk/crewdraft/blob/main/docs/design.md) or [report an issue](https://github.com/Arnab-apk/crewdraft/issues).

[Changelog](https://github.com/Arnab-apk/crewdraft/blob/main/CHANGELOG.md) · [MIT license](https://github.com/Arnab-apk/crewdraft/blob/main/LICENSE)
