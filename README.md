<h1 align="center">CrewDraft</h1>

<p align="center"><b>Skills try out. The best ones make your AI crew.</b></p>

<p align="center"><img src="docs/demo.gif" width="858" alt="The CrewDraft terminal app: a practice crew plans, asks a question, asks to run a command and finishes its tasks"></p>

You have an idea. There are thousands of agent skills, and nobody can tell you which ones help. CrewDraft finds the ones that fit, races them against plain Claude, and sets up a crew from the winners. **Claude Code or Codex** does the work, and you run it all from one calm terminal screen.

```
npx crewdraft
```

New here? `npx crewdraft tour` shows you around in a minute, for free.

You need [Node.js](https://nodejs.org) 22.13 or newer, git, and [Claude Code](https://claude.com/claude-code) or [Codex](https://developers.openai.com/codex/cli). One is enough. CrewDraft asks you to connect them the first time.

## What happens

1. **Scout.** Type your idea. CrewDraft shortlists skills for each job, tells you why, and scans them. Free.
2. **Tryouts.** Each skill does the same task as plain Claude, five times each. Hidden checks score the work. You set the limit first.
3. **Draft.** Winners become a crew of 2 to 5 agents with a shared spec, task list and decisions log.
4. **Build.** Plan and run the crew from the control room. Agents that get stuck call you.

**The rule: a skill that cannot beat plain Claude does not make the team.** Every skill in a crew costs tokens on every run, so it has to earn its place.

## The control room

- **Claude Code or Codex, per agent.** Press `x` to choose who runs an agent and with which model. The new one gets a handover and carries on.
- **Your limits, always in sight.** What is left of the 5-hour and weekly limits, straight from each tool. If one runs out, switch that agent to the other, or let the crew carry on by itself after the reset.
- **See and undo.** `v` shows every file an agent changed. `u` takes a change back, all of it or nothing. Your own git history is never touched.
- **Talk any time.** Send a message while an agent works. It reads it before it calls the task done.
- **It calls you.** A sound and the window title tell you when someone needs you.

| Key | What it does |
| --- | --- |
| `p` | Plan with the lead |
| `a` | Start everything that is ready, and keep going |
| `Space` | Go to the next agent that needs you |
| `y` `n` | Allow or refuse what it asks |
| `m` | Answer or message an agent |
| `x` | Choose Claude Code or Codex, and the model |
| `v` | See what it changed, and undo it |
| `s` | Stop an agent |
| `o` | Open its own full session, then come back |
| `c` | Connect your accounts |
| `+` `-` | Change the spending limit |

`?` lists the rest, and the mouse works too. Quitting stops the agents and keeps their sessions, so you can carry on later.

## Without the app

```bash
npx crewdraft scout "food waste app for hostels"                # only look, free
npx crewdraft tryout "food waste app for hostels" --only ui,api # only test
npx crewdraft "food waste app for hostels" --no-tryouts --yes   # pick by match, free
npx crewdraft use owner/repo                                    # set up someone else's crew
npx crewdraft check                                             # did any skill change since?
npx crewdraft accounts                                          # connect Claude Code and Codex
npx crewdraft open --agent codex                                # run the crew here on Codex
```

`crewdraft --help` has every option. `--source owner/repo` adds your own skills to the tryouts.

## Crew cards

Every crew comes with a `crew.json`. It pins each skill to a commit and a fingerprint. Commit it, and anyone can set up the same crew with `npx crewdraft use you/your-repo`.

## How far to trust the results

- "We cannot tell" is a real answer. It shows up as **BENCHED** or **UNSURE**.
- We measured the verdict on 2,000 made-up tryouts with five runs a side. A skill that changes nothing still gets drafted by luck about 8% of the time. A true 30-point gain is found about 92% of the time, a 20-point gain about 61%. Use `--rounds 10` for a closer look.
- There is one task per job so far: design, database, API, security, bug fixing and testing. A skill can be great at something we do not test. Skills for other jobs are picked by match and marked **not tested**.
- Results depend on the model. CrewDraft remembers them for 30 days and never mixes models.
- Tryouts run on Claude Code only. A skill that helps Claude may help Codex less, or more. We have not measured that.

## Money

- Nothing runs until you agree, and scripts have to pass `--yes`.
- A run starts only if its own cap still fits in your limit. Claude Code can pass a cap by a little, so treat the limit as close, not exact.
- Claude Code reports dollars and Codex reports tokens, so each has its own limit: $5 and 2 million tokens to begin with. Tokens read from cache are not counted.
- Dollars are Claude Code's own estimates. What you pay depends on your plan.

## Safety

- Skills are fetched at a fixed commit and checked against a fingerprint.
- CrewDraft blocks hidden characters, "ignore your instructions", disguised code and key theft. Skills from outside the catalog are also blocked if they run commands on load, add hooks or approve themselves.
- If [SkillSpector](https://github.com/NVIDIA/SkillSpector) is installed, it gives a second opinion.
- During tryouts the agent has no shell and no web access. The code it writes runs in a locked-down Node process that cannot read your files, start programs or see your keys. Node 22 cannot block the network there.
- The crew works in your project. In `auto` mode, the default, Claude Code and Codex review risky steps themselves. When they refuse one, `y` allows exactly the command you see. Codex also stays in its sandbox: it writes in the project folder only and has no network. A step that needs more is reviewed first.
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
