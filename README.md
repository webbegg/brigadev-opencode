# brigadev

An automated workflow for OpenCode, built on [Matt Pocock's skills](https://www.aihero.dev/skills)
with [grill-with-ui](https://github.com/jasonku09/grill-with-ui) as the grilling surface. You
make the decisions up front on a browser page; the agent turns them into a spec, tickets and
code. See [docs/plan.md](docs/plan.md).

## Quick start

In any git repo with a passing test command:

1. Once per repo, run `@setup-matt-pocock-skills` and choose the local markdown tracker.
2. `/ship <idea>`. A browser page opens with the grill's questions, each with a recommendation.
   Answer, discuss, press **Send to Agent**, and repeat. The last two rounds ask you to approve
   the test seams and the ticket breakdown. Press **Finish grill**.
3. Walk away. The agent writes the spec and tickets, builds the tickets in parallel test-first,
   reviews the result and fixes it, all on a `ship/<slug>` branch.
4. Read `.scratch/<slug>/brief.md` on that branch: what was built, what needs a human, the test
   result, and the commands to merge or drop it. Nothing is pushed or merged for you.

Not sure which route fits? `@ask-brigadev <your situation>`.

## Commands and skills

| Type | What it does |
| --- | --- |
| `/ship <idea>` | The whole flow above. `/ship --from <design doc>` skips the grill when the doc has a Build plan; `/ship resume` continues a stopped run. |
| `/grill <topic>` | Design only: the page grill, leaving a design doc, `GLOSSARY.md` entries and ADRs, optionally with a Build plan. `/grill resume` continues one. |
| `@ask-brigadev` | Which brigadev or Matt flow fits your situation. |

Behind them: [ship](skills/ship/SKILL.md) (the orchestrator), [grill-ui-docs](skills/grill-ui-docs/SKILL.md)
(grill-with-ui plus domain-modeling, the OpenCode listener and the build plan round) and
[ask-brigadev](skills/ask-brigadev/SKILL.md). Each run is recorded in `.scratch/<slug>/ship.json`.

The agents in `agents/` cannot `git push`, `reset --hard` or `clean`; the subagents among them
also cannot ask questions or launch subagents, and `ship-reviewer` cannot edit files.

## Layout

- `.agents/skills/`: Matt's skills, installed by `npx skills` and pinned in `skills-lock.json`. Never edited.
- `vendor/grill-with-ui/`: grill-with-ui's run-time files at a pinned commit (`VERSION`). Never edited.
- `skills/`: brigadev's own skills.
- `agents/`, `commands/`, `profiles.json`: OpenCode agents (model-free templates), commands, and model profiles.
- `plugin/`: the OpenCode plugin (`index.ts`) and the logic it runs (`load.mjs`).
- `scripts/`: `profile.mjs list`, `update-grill-with-ui.sh`, the smoke runs in `smoke/`, and the Phase 0 probes in `spikes/`.
- `test/`: `npm test`.
- `docs/`: the plan and spike results.

## Install

brigadev is an OpenCode plugin. On any computer with OpenCode V2, git and Node 20 or newer:

```sh
opencode plugin add github:webbegg/brigadev-opencode#main
```

That clones it, adds it to `~/.config/opencode/opencode.jsonc` and registers everything: the
skills (brigadev's, grill-with-ui and Matt Pocock's), the four agents and `/ship` and `/grill`.
Following `#main` means OpenCode checks for updates at startup and every 24 hours; pin a tag
(`#v0.1.0`) or a commit to stay put. `opencode plugin update` updates on demand.

To pick a profile, turn the entry into the object form:

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "github:webbegg/brigadev-opencode#main", "options": { "profile": "balanced" } }
  ]
}
```

The profiles name this setup's `claude-agent/opus`, `sonnet` and `haiku` models. On a computer
whose providers differ (check `opencode models`), override each role with `models`, for example
`"options": { "profile": "balanced", "models": { "plan": "anthropic/claude-opus-5-5", "review": "anthropic/claude-opus-5-5", "implement": "anthropic/claude-sonnet-5-5", "light": "anthropic/claude-haiku-5-5" } }`.

A skill a project already defines (for example Matt's skills installed with `npx skills` into
`.agents/skills`) wins over the plugin's copy.

**Developing brigadev itself**: point the entry at the working copy instead
(`"package": "~/projects/_proto/brigadev"`, a local directory), so edits load without a commit
and an update.

## Model profiles

Each kind of work runs as its own agent, and a profile picks each agent's model
(`profiles.json`):

| Profile | plan (`brigadev-planner`) | review (`ship-reviewer`) | implement (`ship-implementer`) | light (`brigadev-light`) |
| --- | --- | --- | --- | --- |
| `balanced` (default) | opus | opus | sonnet | haiku |
| `max` | opus | opus | opus | opus |
| `cheap` | sonnet | sonnet | sonnet | haiku |

Choose one with the plugin's `profile` option, and override single roles with `models`;
OpenCode reloads the plugin when the config is saved. `node scripts/profile.mjs list` prints the
profiles. `/grill` and `/ship` run their session as `brigadev-planner`, and that agent stays
selected in the session afterwards.

## Testing

- `npm test`: fast, no model calls. Covers the scripts (`export-adrs`, `check-build-plan`,
  `ship-state`, `profile`, the plugin's `load`), the grill-with-ui listener contract, and static checks that every
  skill, agent, command, script path and grill-with-ui flag a brigadev file names still exists.
- `node scripts/smoke/grill-ui-docs.mjs --project <repo> [--build-plan]` and
  `node scripts/smoke/ship.mjs --project <repo> --doc <design doc>`: real OpenCode sessions
  against a throwaway repo (this repo uses `sandbox/`). They cost model tokens and take minutes.

## Updating upstreams

- Matt's skills: `npx skills update`, then `npm test` (the skill-reference test catches renames).
- grill-with-ui: `scripts/update-grill-with-ui.sh <commit-or-tag>` (runs upstream's server tests
  first), then `npm test` and commit.
- Either way, commit and push: installs following `#main` pick it up within a day.

## License

MIT, see [LICENSE](LICENSE). Bundled third-party software keeps its own license, see [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).
