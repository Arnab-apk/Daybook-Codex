# Contributing

```bash
git clone https://github.com/Arnab-apk/Daybook-Codex
cd Daybook-Codex
npm test              # no install step, there are no dependencies
node bin/crewdraft.js
```

Tests use a pretend `claude` and a pretend `codex`, so they cost nothing.

## Add a skill

1. Add it to `catalog/sources.json`: the repo, the folder, which jobs it covers and one plain sentence on why.
2. Run `npm run catalog`. It pins the skill, scans it and writes `catalog.json`.
3. If a scanner complains, read those lines. Add what they really are as `reviewed`, or leave the skill out.

A skill needs a public GitHub repo and must not have `disable-model-invocation`, because a crew could not use it.

## Add a tryout task

Each task is a folder in `tasks/`:

| File | What it is |
| --- | --- |
| `task.json` | The job it tests and a short title |
| `prompt.md` | What the agent is asked to do |
| `starter/` | The files it starts with |
| `check.js` | Hidden checks, 10 or more, each worth the same |
| `solution/` | A solution that passes every check |

A good task looks like real work, needs no packages, and has checks that good developers care about but the prompt does not spell out. Do not check style or exact wording.

`npm run check:tasks` proves the solution passes everything and the starter does not. Please also add a test with a common mistake, to show a check catches it.

## Code

- No runtime dependencies.
- Plain words on screen. Say what happened and what to do next.
- Anything from a skill, a card or an agent is untrusted text. Paint it with `canvas.text` or `clean()`, and never put it in a command or a prompt.
