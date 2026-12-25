<h1 align="center">CrewDraft</h1>

<p align="center"><b>Skills try out. The best ones make your AI crew.</b></p>

<p align="center"><img src="docs/demo.gif" width="858" alt="The CrewDraft terminal app: a practice crew plans, asks a question, asks to run a command and finishes its tasks"></p>

You have an idea. There are thousands of agent skills, and nobody can tell you which ones help. CrewDraft finds the ones that fit, races them against plain Claude, and sets up a Claude Code crew from the winners. You run that crew from one terminal screen.

```
npx crewdraft
```

New here? `npx crewdraft tour` shows you around in a minute, for free.

You need [Node.js](https://nodejs.org) 22.13 or newer, git, and [Claude Code](https://claude.com/claude-code).

## What happens

1. **Scout.** Type your idea. CrewDraft shortlists skills for each job, tells you why, and scans them. Free.
2. **Tryouts.** Each skill does the same task as plain Claude, five times each. Hidden checks score the work. You set the limit first.
3. **Draft.** Winners become a crew of 2 to 5 agents with a shared spec, task list and decisions log.
4. **Build.** Plan and run the crew from the control room. Agents that get stuck raise a hand.

**The rule: a skill that cannot beat plain Claude does not make the team.** Every skill in a crew costs tokens on every run, so it has to earn its place.

## The control room

| Key | What it does |
| --- | --- |
| `p` | Plan with the lead |
| `a` | Start everything that is ready, and keep going |
| `Space` | Go to the next agent that needs you |
| `y` `n` | Allow or refuse what it asks |
| `m` | Answer or message an agent |
| `s` | Stop an agent |
| `o` | Open its full Claude Code session, then come back |
| `+` `-` | Change the spending limit |

`?` lists the rest. Quitting stops the agents and keeps their sessions, so you can carry on later.

## Without the app

```bash
npx crewdraft scout "food waste app for hostels"                # only look, free
npx crewdraft tryout "food waste app for hostels" --only ui,api # only test
npx crewdraft "food waste app for hostels" --no-tryouts --yes   # pick by match, free
npx crewdraft use owner/repo                                    # set up someone else's crew
npx crewdraft check                                             # did any skill change since?
```

`crewdraft --help` has every option. `--source owner/repo` adds your own skills to the tryouts.

## Crew cards

Every crew comes with a `crew.json`. It pins each skill to a commit and a fingerprint. Commit it, and anyone can set up the same crew with `npx crewdraft use you/your-repo`.

## How far to trust the results

- "We cannot tell" is a real answer. It shows up as **BENCHED** or **UNSURE**.
- We measured the verdict on 2,000 made-up tryouts with five runs a side. A skill that changes nothing still gets drafted by luck about 8% of the time. A true 30-point gain is found about 92% of the time, a 20-point gain about 61%. Use `--rounds 10` for a closer look.
- There is one task per job so far: design, database, API, security, bug fixing and testing. A skill can be great at something we do not test. Skills for other jobs are picked by match and marked **not tested**.
- Results depend on the model. CrewDraft remembers them for 30 days and never mixes models.

## Money

- Nothing runs until you agree, and scripts have to pass `--yes`.
- A run starts only if its own cap still fits in your limit. Claude Code can pass a cap by a little, so treat the limit as close, not exact.
- Costs are Claude Code's own estimates. What you pay depends on your plan.

## Safety

- Skills are fetched at a fixed commit and checked against a fingerprint.
- CrewDraft blocks hidden characters, "ignore your instructions", disguised code and key theft. Skills from outside the catalog are also blocked if they run commands on load, add hooks or approve themselves.
- If [SkillSpector](https://github.com/NVIDIA/SkillSpector) is installed, it gives a second opinion.
- During tryouts the agent has no shell and no web access. The code it writes runs in a locked-down Node process that cannot read your files, start programs or see your keys. Node 22 cannot block the network there.
- The crew itself works in your project with your Claude Code permissions. `auto` mode, the default, lets Claude Code review each action. When it refuses one, `y` allows exactly the command you see.

No scanner catches everything. Read what you install.

## Not there yet

- Only Claude Code for now.
- No public results table yet. Yours stay on your computer.
- Agents stop when you quit. They do not run in the background.

## Help out

The most useful thing you can add is a **skill** or a **tryout task**. Both are small: see [CONTRIBUTING.md](CONTRIBUTING.md). How it all works is in [docs/design.md](docs/design.md).

MIT
