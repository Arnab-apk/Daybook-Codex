# CrewDraft design

Status: first version (Levels 1 to 3).

## What it is

`npx crewdraft "your idea"` finds agent skills that fit the idea, makes them
compete on small tasks, and sets up a Claude Code crew from the winners.

First users: hackathon builders. They start from an idea, not a repo, and have
no time to compare hundreds of skills.

## Why

Installers match skills to a stack but never ask whether a skill helps.
Benchmark tools answer that, but you must already know which skills to test.
CrewDraft joins the two and ends with a crew you can use.

The rule that shapes everything: **a skill that cannot beat plain Claude does
not make the team.** Every preloaded skill costs context on every run.

## Goals

- Start from one sentence. No repo needed.
- Explain every pick in plain words.
- Say "we could not tell" when the results are not clear.
- Pin every skill to a commit and a hash.
- Write a crew card (`crew.json`) that rebuilds the same crew elsewhere.

## Non-goals for this version

- Building the app end to end without you. You start the crew and approve what it does.
- A public leaderboard.
- Agents other than Claude Code.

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
- A permutation test compares the runs. With 5 runs a side, a skill that changes
  nothing is drafted by luck about 8% of the time, and a true 30-point gain is
  found about 92% of the time (measured on 2,000 made-up tryouts).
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

### Budget

Each run has its own cap, and a new run starts only if its full cap still fits
in the total. Claude Code can pass a cap slightly, so the total is close rather
than exact.

## Later

- Level 4: the crew builds the app inside a cost cap and shows proof it runs.
- Level 5: public leaderboard from shared results.
- Level 6: Codex, Cursor and community crews.
