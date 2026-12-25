<h1 align="center">CrewDraft</h1>

<p align="center"><b>Skills try out. The best ones make your AI crew.</b></p>

<p align="center"><img src="docs/demo.gif" width="858" alt="The CrewDraft terminal app: a practice crew plans, asks a question, asks to run a command and finishes its tasks"></p>

You have an idea. There are thousands of agent skills, and nobody can tell you which ones help. CrewDraft finds the ones that fit, races them against plain Claude, and sets up a crew from the winners. **Claude Code or Codex** does the work, and you run it all from one calm terminal screen.

**In this guide:** [Install](#install) · [Your first crew](#your-first-crew) · [The control room](#the-control-room) · [How do I...](#how-do-i) · [Without the app](#without-the-app) · [All options](#all-options) · [When something goes wrong](#when-something-goes-wrong) · [Money](#money) · [Safety](#safety)

## Install

One line sets up everything. It installs [Git](https://git-scm.com) and [Node.js](https://nodejs.org) if you do not have them, then CrewDraft. What you already have is left alone.

**Windows**, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/Arnab-apk/Daybook-Codex/main/install.ps1 | iex
```

**macOS and Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/Arnab-apk/Daybook-Codex/main/install.sh | sh
```

**With npm**, if you have Git and Node.js 22.13 or newer:

```bash
npm install -g github:Arnab-apk/Daybook-Codex
```

Now `crewdraft` works in every folder. To try it without installing, use `npx github:Arnab-apk/Daybook-Codex`.

You also need [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex/cli). One is enough, both is better. If one is missing, CrewDraft installs it for you the first time you start it, after you press `Enter`.

| To | Run |
| --- | --- |
| Update | the install command again |
| Remove | `npm uninstall -g crewdraft` |

This is an early version. Save your work in git before you let a crew loose on a project you care about.

## Your first crew

```bash
cd my-projects
crewdraft
```

**1. Take the tour.** It opens the first time, takes a minute and is free. `crewdraft tour` shows it again.

**2. Connect your accounts.** CrewDraft shows whether Claude Code and Codex are ready. Press `Enter` on one that is not. It gets installed if it is missing, and then its own sign-in page opens in your browser. Press `Esc` to go on.

**3. Type your idea** in a few words, such as `food waste tracker for my hostel`, and press `Enter`. `Tab` fills in an example.

**4. Check the skills it found.** Each line is a skill, and the text below says why it was picked. This part is free.

| Key | What it does |
| --- | --- |
| `Space` | Take a skill out, or put it back |
| `k` `x` | Change the kind of app, or the stack |
| `1` to `4` | Add or remove logins, payments, AI and live updates |
| `d` | Skip the tryouts and pick by match. **Free** |
| `Enter` | Test the skills first. **Uses your Claude plan** |

**5. Run the tryouts, if you want.** You see the limit first and change it with `+` and `-`. `Enter` starts. Each skill does the same task as plain Claude, and hidden checks score the work.

**6. Set up the crew.** `Tab` chooses Claude Code or Codex. Then choose the folder and press `Enter`. Your own files are never replaced unless you press `Ctrl+F`.

**7. Build.** The control room opens. Press `p`, say what the first version must do, and press `Enter`. When the plan is there, press `a` to start everything.

That is all. The line at the bottom always tells you the next step. Press `q` to stop, and run `crewdraft` in the same folder to carry on.

## The control room

<img src="docs/control-room.png" alt="The control room: agents, tasks and usage on the left, one agent in full on the right, and a question at the bottom">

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
| `m` | Send a message, also while it works |
| `o` | Open its full Claude Code or Codex session, then come back |
| **Look closer** | |
| `t` | See fresh input, cache reads and writes, output and cache hit rates |
| `v` | See what it changed, and undo it |
| `←` `→` or `1` to `6` | Choose an agent |
| `↑` `↓` | Choose a task |
| `PgUp` `PgDn` | Read back what it did |
| **Set up** | |
| `x` | Choose Claude Code or Codex, and the model |
| `c` | Connect your accounts |
| `+` `-` | Raise or lower the spending limit |
| `?` `q` | All keys, or quit |

The mouse works too: click an agent, a task or a key, and scroll to read back. Hold `Shift` to select text.

## How do I...

### Use Codex instead of Claude

Press `x` in the control room. Pick the tool with `Tab` and the model with `↑` `↓`. `Enter` changes this agent, `A` changes everyone. You can mix them, such as Frontend on Claude and Backend on Codex.

<img src="docs/choose.png" alt="Choosing who runs an agent: both tools with their plan, what is left of each limit, and the models">

For a crew you already have: `crewdraft open --agent codex`.

### See how much of my plan is left

It is on the left of the control room, under **USAGE LEFT**: the 5-hour limit and the weekly one. `x` also shows when each resets. `crewdraft accounts` shows both without opening a crew.

### Carry on when a limit runs out

The agent stops and says when the limit resets. You can:

- press `x` and `Enter` to move it to the other tool. It gets the task and a summary of the work so far.
- leave auto on and wait. The crew carries on by itself after the reset, as long as CrewDraft stays open.

### Check or undo what an agent did

Press `v`. Choose a file with `↑` `↓` and go to older changes with `←`. `u` takes the whole change back and puts the task on the list again. Your own git history is never touched.

<img src="docs/changes.png" alt="The changes screen: files an agent changed, with the lines it added and removed">

### Change my mind while it works

Press `m` and type. The agent reads it before it calls the task done. For something urgent, press `s` first, then `m`.

### Decide how much agents may do alone

Start with `crewdraft --permission <mode>`:

| Mode | What it means |
| --- | --- |
| `auto` | Claude Code and Codex review risky steps themselves. What they refuse comes to you. This is the default |
| `acceptEdits` | They edit files alone, and ask you about risky commands |
| `manual` | They ask about every change. Slow, but nothing surprises you |

If something is too broad to allow with `y`, press `o` and answer in the real session.

### Use it in a project I already have

Run `crewdraft` in your project, go through the steps, and type that folder when it asks where to set up. The crew's files go next to your code.

### Add my own skills

`crewdraft --source owner/repo` also looks in that GitHub repo. Repeat it for more.

### Share my crew

Commit `crew.json`. It pins every skill to an exact version. Anyone can then run `crewdraft use you/your-repo` and get the same crew.

### See token usage

Press `t` or run `crewdraft tokens analyze` (alias `crewdraft cache stats`). Add `--json` for the per-agent and per-harness counters. These cover completed crew turns since tracking began. Missing usage is excluded. The hit rate divides cache reads by total input, including new cache writes. It says nothing about the price of a token. Claude dollars and Codex fresh input plus output still have separate limits.

### Hand off a task

Switching tools automatically passes an extract of the current task, the last issue, file paths and recent steps. Each extract is limited to 1,600 characters and uses no model call. Run `crewdraft memory compact` to preview saved active tasks or `crewdraft memory export` for JSON on stdout. Review notes before sharing. They may contain private project details despite basic redaction. They do not carry approval grants or replace the original session.

### Choose a crew budget mode

Try `crewdraft open --mode adaptive --eco-claude haiku`. The default `balanced` keeps the existing turn limit. Choose `eco` to halve the cap and request focused reads and small diffs. When snapshots are available, up to five likely paths come from the Git tree. Choose `performance` to ask for edge cases and verification at the normal cap.

`adaptive` looks at the task title, dependencies and remaining budget. It favors eco for docs or a low balance and performance for complex changes such as migrations. It can shrink the cap to use a remaining balance of at least a quarter turn. Running turns reserve their caps. Usage reports can arrive late, so a turn can overshoot.

Set `--eco-claude` or `--eco-codex` to route new eco sessions to a model you have access to. A pinned model takes priority. These options apply when opening the crew. Provider caching and actual savings depend on your workload.

Run `crewdraft tokens forecast --json` to estimate remaining turns from the last 20 positive spend samples for each harness. Estimates start after three samples and exclude in-flight spend.

## Without the app

```bash
crewdraft scout "food waste app for hostels"                # only look, free
crewdraft tryout "food waste app for hostels" --only ui,api # only test
crewdraft "food waste app for hostels" --no-tryouts --yes   # pick by match, free
crewdraft use owner/repo                                    # set up someone else's crew
crewdraft check                                             # did any skill change since?
crewdraft accounts                                          # connect, and see what is left
```

## All options

| Option | What it does | Default |
| --- | --- | --- |
| `--agent <name>` | `claude` or `codex` runs the crew | what you chose before |
| `--crew-model <name>` | Model for the crew | the tool's own |
| `--permission <mode>` | `auto`, `acceptEdits` or `manual` | `auto` |
| `--kind <kind>` | `web`, `mobile`, `api` or `cli` | from your idea |
| `--stack <stack>` | `nextjs-supabase`, `react-node`, `expo-supabase`, `node` or `any` | from the kind |
| `--source <repo>` | Also look for skills in this GitHub repo | |
| `--rivals <n>` | Skills competing for each job, 1 to 3 | 2 |
| `--no-tryouts` | Pick by match only | |
| `--only <jobs>` | Test only these, like `ui,api` | all |
| `--rounds <n>` | Runs per skill, 4 to 20. More is surer | 5 |
| `--mode <name>` | Crew budget mode | `balanced` |
| `--eco-claude <model>`, `--eco-codex <model>` | Model for new eco sessions | |
| `--budget <usd>` | Spending limit | 5 |
| `--model <name>` | Model for the tryouts | `sonnet` |
| `--parallel <n>` | Tryout runs at the same time, 1 to 8 | 3 |
| `--dir <folder>` | Work in this folder | here |
| `--force` | Replace files that are already there | |
| `--plain` | Plain text, no full-screen app | |
| `--calm` | No animations | |
| `--mute` | No sound when an agent needs you | |
| `-y`, `--yes` | Accept the suggestions, ask nothing | |
| `--json` | Print the result as JSON | |

## What it puts in your project

| File | What it is |
| --- | --- |
| `crew/spec.md` | What you are building. Change it any time |
| `crew/tasks.md` | The task list. You can edit it by hand |
| `crew/decisions.md` | What the agents agreed on |
| `.claude/agents/` | One file per crew member |
| `.claude/skills/` | The skills. Codex reads the same ones |
| `crew.json` | The crew card, for sharing |

Sessions, results and undo history stay on your computer, in `.cache/crewdraft` in your home folder.

## When something goes wrong

| What you see | What to do |
| --- | --- |
| `crewdraft` is not recognized | Close the terminal and open a new one |
| PowerShell says running scripts is disabled | Type `crewdraft.cmd` instead, or use Command Prompt |
| Not installed, or not connected | Press `c`, then `Enter` |
| Something could pass your limit | Press `+` |
| An agent goes the wrong way | Press `s`, then `m` and tell it. Or `v` and `u` to take it back |
| Undo is refused | The files changed again since. Undo the newer change first |
| Strange symbols or a broken layout | On Windows, use Windows Terminal. `--plain` works everywhere |
| Your Claude Code is too old | Run `claude update` |

Still stuck? [Open an issue](https://github.com/Arnab-apk/Daybook-Codex/issues) and say what you did and what you saw.

## How far to trust the results

**The rule: a skill that cannot beat plain Claude does not make the team.** Every skill costs tokens on every run, so it has to earn its place.

- "We cannot tell" is a real answer. It shows up as **BENCHED** or **UNSURE**.
- We measured the verdict on 2,000 made-up tryouts with five runs a side. A skill that changes nothing still gets drafted by luck about 8% of the time. A true 30-point gain is found about 92% of the time, a 20-point gain about 61%. Use `--rounds 10` for a closer look.
- There is one task per job so far: design, database, API, security, bug fixing and testing. A skill can be great at something we do not test. Skills for other jobs are picked by match and marked **not tested**.
- Results depend on the model. CrewDraft remembers them for 30 days and never mixes models.
- Tryouts run on Claude Code only. A skill that helps Claude may help Codex less, or more. We have not measured that.

## Money

- Free: the tour, finding skills, setting up a crew, and looking at your limits.
- Uses your plan or credits: tryouts, and everything agents do. Nothing starts until you agree, and scripts have to pass `--yes`.
- Claude Code reports dollars and Codex reports tokens, so each has its own limit: $5 and 2 million tokens to begin with. Tokens read from cache are not counted.
- A turn starts only if its own cap still fits in your limit. A cap can be passed by a little, so treat the limit as close, not exact.
- Dollars are Claude Code's own estimates. What you pay depends on your plan.

## Safety

- Skills are fetched at a fixed commit and checked against a fingerprint.
- CrewDraft blocks hidden characters, "ignore your instructions", disguised code and key theft. Skills from outside the catalog are also blocked if they run commands on load, add hooks or approve themselves.
- If [SkillSpector](https://github.com/NVIDIA/SkillSpector) is installed, it gives a second opinion.
- During tryouts the agent has no shell and no web access. The code it writes runs in a locked-down Node process that cannot read your files, start programs or see your keys. Node 22 cannot block the network there.
- The crew works in your project. `y` allows exactly the action you see and nothing more. Codex also stays in its sandbox: it writes in the project folder only and has no network. A step that needs more is reviewed first.
- You sign in on each tool's own page, in your browser. CrewDraft never sees a password or a key.
- To undo changes, CrewDraft keeps copies of your project's files in its cache folder on your computer. It leaves out `.env` files and everything in `.gitignore`.

No scanner catches everything. Read what you install.

## Not there yet

- Only Claude Code and Codex.
- Agents share one folder. Tasks are planned so they do not touch the same files, but nothing enforces it.
- No public results table yet. Yours stay on your computer.
- Agents stop when you quit. They do not run in the background.

## Help out

The most useful thing you can add is a **skill** or a **tryout task**. Both are small: see [CONTRIBUTING.md](CONTRIBUTING.md). How it all works is in [docs/design.md](docs/design.md).

MIT
