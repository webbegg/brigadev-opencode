# brigadev

An automated workflow for OpenCode, built on [Matt Pocock's skills](https://www.aihero.dev/skills)
with [grill-with-ui](https://github.com/jasonku09/grill-with-ui) as the grilling surface. You
make the decisions up front on a browser page; the agent turns them into a spec, tickets and
code. See [docs/plan.md](docs/plan.md).

## Layout

- `.agents/skills/`: Matt's skills, installed by `npx skills` and pinned in `skills-lock.json`. Never edited.
- `vendor/grill-with-ui/`: pinned git submodule. Never edited.
- `skills/`: brigadev's own skills, plus a symlink to grill-with-ui.
- `scripts/`, `test/`: tooling and tests (`npm test`).
- `docs/`: the plan and spike results.

## Skills

Only you can start these (type `@<id>` in OpenCode):

- **[grill-ui-docs](skills/grill-ui-docs/SKILL.md)**: grill an idea on the grill-with-ui browser
  page while `GLOSSARY.md` grows as terms settle and durable decisions become ADRs at Finish.
  `@grill-ui-docs <topic>` or `@grill-ui-docs resume`.
- **[ship](skills/ship/SKILL.md)**: the whole flow. Grill on the page (ending with an approved
  build plan), then spec, tickets, a parallel test-first build and code review on a
  `ship/<slug>` branch, with no questions, ending in a brief. `/ship <idea>`,
  `/ship --from <design doc>` or `/ship resume`.

`/grill <topic>` runs grill-ui-docs as the plan role. The agents in `agents/` cannot `git push`,
`reset --hard` or `clean`; the subagents among them also cannot ask questions or launch
subagents, and `ship-reviewer` cannot edit files.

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

## Updating upstreams

- Matt's skills: `npx skills update`, then `npm test` (the skill-reference test catches renames).
- grill-with-ui: `git -C vendor/grill-with-ui fetch && git -C vendor/grill-with-ui checkout <commit>`,
  run its tests, then commit the new pin.
