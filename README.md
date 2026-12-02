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

Every project then sees Matt's skills, grill-with-ui and brigadev's skills. Node 20 or newer is
required by grill-with-ui.

## Updating upstreams

- Matt's skills: `npx skills update`, then `npm test` (the skill-reference test catches renames).
- grill-with-ui: `git -C vendor/grill-with-ui fetch && git -C vendor/grill-with-ui checkout <commit>`,
  run its tests, then commit the new pin.
