# Changelog

## 0.6.0

- The crew can have a natural voice. `crewdraft voice` or `/natural` downloads it once (153 MB, after you say yes). It is the same voice on every computer and on crewdraft.dev, it runs on your computer, and nothing the crew says is sent anywhere. Without it, agents use your computer's own voice as before
- Hackathon mode: `crewdraft hackathon "your idea" --deadline 6h`, or `h` in the control room. The lead plans the thinnest version that shows your idea and marks the rest as extras. A countdown shows what time is left
- When time runs out, extras that nobody started are left out, the last ones first. You see which ones and why, and `Space` brings them back. What the demo needs is never left out by itself, and nothing that runs is stopped. A task that an agent takes off the list shows up there too
- After three finished tasks it knows how long one usually takes here, and says if the rest still fits. It counts with the time until a plan resets
- At the end you get `crew/demo.md`: a 3-minute script, what is real and what is not, a plan B and judge questions. The lead writes it in one turn. If your plan or limit is used up, CrewDraft makes a simple one without a model. `p` practises the questions with you, free
- `[-]` in `crew/tasks.md` means left out, and `(extra)` means that the demo works without it
- Your permissions, spending limit, checks and undo work as before

## 0.5.0

- `b` tests your app. CrewDraft starts it, opens it in a real browser that is on your computer, goes through the pages, fills in forms and presses buttons, and then tries what people really type, such as 1,200. You get what is broken, the steps to see it and pictures. It uses no tokens. `f` turns the bugs into tasks for the crew, and it looks again when every task is done
- `crewdraft test` does the same without a crew, in any web project. It ends with exit code 1 when something is broken, and `--json` is for scripts
- `d` starts a skill duel on a real task: two agents build it, each in its own copy, with one skill of difference. Your checks decide, then the app test, then what it used. The better work goes into your project and its skill stays. The other result is kept under `v`. It costs about twice as much for that task, and you see the limit before it starts
- `/test` and `/duel T1` do these as commands
- An edit of `crew/tasks.md` that came at the same moment as the one before could be missed until the next edit

## 0.4.0

- `w` shows the skills of the crew as a league table that moves with every finished task: passed at the first try, after a repair, or dropped. Give an agent another skill there in the middle of a project, from the catalog or from online. After three checked tasks, form also counts when CrewDraft suggests skills
- When the plan is ready, and before anyone builds, CrewDraft compares the tasks with each skill's text and suggests better ones for each agent, from the catalog and from online. It costs no tokens, and it looks again once a day
- Newer versions of the skills you use: you see that there is one, how much changed and where to read it, and `u` in the ranking takes it after a safety check
- Find more skills online while you look at the list. It asks skills.sh for the topics of your idea, in fixed words, and leaves out what is about something else. `--offline` turns it off. `/` searches for words of your own. Each one is pinned to a commit and checked, unsafe ones are left out, and nothing is used until you switch it on
- Agents get names that fit your project, like Live Map or Payments. While it plans, the lead can shape the crew again in `crew/crew.md`: who joins, who leaves and what they are called. Nobody who worked or has a task is removed
- Agents write down what they looked up in `crew/notes.md`, so nobody looks for it twice
- OpenCode as a third tool, for people without a subscription: free models, models on your own computer, and keys for NVIDIA, OpenRouter, Groq, Gemini and many more. Limits count tokens, and dollars too when there is a price
- Choose how hard a model thinks with `x` or `--effort`, from the levels it has. `auto` picks one for each task and goes one up after a failed check
- See how many tokens per second each model gives you, measured on your own work
- Type `/` in the control room for commands, such as `/plan`, `/tell backend ...`, `/stop all` or `/budget 500k`
- Talk with the crew: `Ctrl+T` or `/voice` to speak, and the agent answers aloud with the voice of your computer. Bars move with the real sound, yours on Windows and the agent's everywhere. Spoken words only go into text fields, so they can never press a key. `/talk` or `--talk` reads every answer aloud
- Checks also run after a message that made an agent change files, not only after tasks
- The installer for macOS and Linux tries again when a download server is busy
- Scouting is a show now: skills run out as players and go through a gate where they are checked, and each skill you look at has its player next to it. Any key skips it, and `--calm` never plays it

## 0.3.0

- The repository is now github.com/Arnab-apk/crewdraft. Links to the old name, Daybook-Codex, still lead here
- Own copies start with your installed `node_modules`, and with those of the last finished task that changed them, so agents need not install again
- Keep part of your plan free with `l` or `--keep 20`. Below that level no new work starts, and the crew goes on by itself after the reset. With `--switch`, agents may move to the other tool instead of waiting
- What you ask for while CrewDraft still looks up what is left starts as soon as it knows
- Words you send while an agent may not work are kept, and it reads them later
- A Claude turn that you stop now counts for exactly what it used. Before, it could count as nothing. When a turn crashes, or CrewDraft is killed, its whole cap is counted
- Tryouts on Codex with `--agent codex`, or `Tab` in the app. Skills are compared with plain Codex, limits and results are in tokens (`--token-budget`), and Codex gets the same five file tools as Claude Code. Saved Claude Code results stay valid
- `--agent codex` now also decides who does the tryouts. Before, they always ran on Claude Code
- Checks: choose commands with `k` or `--check` that must pass before a task counts as done. Failed tasks stay visible with the output. A repair needs your yes, or a number you allowed before with `--repairs`, and always has to fit in the limit
- Own copies: with `i` or `--isolate`, each task works in a detached git worktree in the cache. Results come in when the task is done, and never replace what you changed in the meantime
- Dropped and undone changes can be brought back with `u`
- Undo now also works for files that are not UTF-8, and sees folders like `build/` when your own git keeps files in them
- A task that was cut off by a crash waits for you, instead of being lost

## 0.2.1

- Added a guided example, installation options and links to the demo and screenshots on npm.
- Updated the package summary and search keywords. The CLI behavior is unchanged.

## 0.2.0

- Cost breaks ties only when the observed scores match on each task.

- Codex: run the whole crew or single agents on it, with its own sandbox and approvals
- Choose the harness and the model for each agent. A new one gets a handover
- What is left of the 5-hour and weekly limits, on screen
- At a limit: switch to the other harness, or carry on after the reset
- One-line installers for Windows, macOS and Linux that also set up Git and Node.js
- Install and connect Claude Code and Codex from inside the app
- See what an agent changed, and undo it
- Send a message while an agent works
- A sound and the window title when someone needs you
- A calmer control room, with mouse support
- A full guide in the README

## 0.1.0

First version.

- Scout: 22 hand-picked skills, pinned and scanned, plus any repo with `--source`
- Tryouts: six tasks with hidden checks, a spending limit and saved results
- Draft: a crew of 2 to 5 agents, a lead, shared notes and a crew card
- App: control room, live tryout race and a one-minute tour
