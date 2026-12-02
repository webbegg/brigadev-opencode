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
- `vendor/grill-with-ui/`: pinned git submodule. Never edited.
- `skills/`: brigadev's own skills, plus a symlink to grill-with-ui.
- `agents/`, `commands/`, `profiles.json`: OpenCode agents (model-free templates), commands, and model profiles.
- `scripts/`: `profile.mjs`, the smoke runs in `smoke/`, and the Phase 0 probes in `spikes/`.
- `test/`: `npm test`.
- `docs/`: the plan and spike results.

## Install

Clone with the submodule, then point OpenCode's global config at the two skill folders:

```sh
git clone --recurse-submodules <brigadev repo> ~/projects/_proto/brigadev
```

```jsonc
// ~/.config/opencode/opencode.jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "skills": [
    "~/projects/_proto/brigadev/.agents/skills",
    "~/projects/_proto/brigadev/skills"
  ]
}
```

Then link the commands and install the agents with a model profile:

```sh
mkdir -p ~/.config/opencode/commands
ln -sfn ~/projects/_proto/brigadev/commands/ship.md ~/.config/opencode/commands/
ln -sfn ~/projects/_proto/brigadev/commands/grill.md ~/.config/opencode/commands/
node ~/projects/_proto/brigadev/scripts/profile.mjs use balanced
```

Every project then sees Matt's skills, grill-with-ui, brigadev's skills, the agents, `/grill`
and `/ship`. Node 20 or newer is required by grill-with-ui.

## Model profiles

Each kind of work runs as its own agent, and a profile picks each agent's model
(`profiles.json`):

| Profile | plan (`brigadev-planner`) | review (`ship-reviewer`) | implement (`ship-implementer`) | light (`brigadev-light`) |
| --- | --- | --- | --- | --- |
| `balanced` (default) | opus | opus | sonnet | haiku |
| `max` | opus | opus | opus | opus |
| `cheap` | sonnet | sonnet | sonnet | haiku |

`node scripts/profile.mjs use <profile>` switches (it checks the models exist first), `show`
prints what is installed, `list` prints every profile. The templates in `agents/` carry no
model; `use` writes copies with the model set into `~/.config/opencode/agents/`, so re-run it
after editing an agent template. `/grill` and `/ship` run their session as `brigadev-planner`,
and that agent stays selected in the session afterwards.

## Testing

- `npm test`: fast, no model calls. Covers the scripts (`export-adrs`, `check-build-plan`,
  `ship-state`, `profile`), the grill-with-ui listener contract, and static checks that every
  skill, agent, command, script path and grill-with-ui flag a brigadev file names still exists.
- `node scripts/smoke/grill-ui-docs.mjs --project <repo> [--build-plan]` and
  `node scripts/smoke/ship.mjs --project <repo> --doc <design doc>`: real OpenCode sessions
  against a throwaway repo (this repo uses `sandbox/`). They cost model tokens and take minutes.

## Updating upstreams

- Matt's skills: `npx skills update`, then `npm test` (the skill-reference test catches renames).
- grill-with-ui: `git -C vendor/grill-with-ui fetch && git -C vendor/grill-with-ui checkout <commit>`,
  run its tests, then commit the new pin.
