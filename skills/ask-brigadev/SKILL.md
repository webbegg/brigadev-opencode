---
name: ask-brigadev
description: Ask which brigadev or Matt Pocock flow fits your situation. A router over brigadev's commands and the skills underneath them.
disable-model-invocation: true
---

# Ask brigadev

Recommend one route for the user's situation, in two or three sentences, naming the command or
skill to type. Before stating what a skill does or that a step can be skipped, read its
`SKILL.md`: the summaries here are for orientation only.

brigadev is Matt Pocock's main flow (grill, spec, tickets, implement, review) with the grill
moved onto a browser page and everything after it automated. The **human decides up front and
reviews once at the end**; that split is what every route below is choosing between.

## brigadev's routes

- **An idea to build, in a git repo** → `/ship <idea>`. The grill runs on the page and ends
  with the human approving the test seams and the ticket breakdown. After Finish, spec, tickets,
  a parallel test-first build and code review run with no questions, on a `ship/<slug>` branch,
  ending in a **brief** at `.scratch/<slug>/brief.md` that says how to take or drop the branch.
  The default route whenever the work is code and the user is happy to review at the end.
- **A design doc that already has a Build plan** → `/ship --from <doc>`. Skips the grill.
- **A run that stopped** (crash, closed session, network) → `/ship resume`.
- **Design only, or not ready to commit to a build** → `/grill <topic>`. Same page, leaving a
  design doc, `GLOSSARY.md` entries and ADRs; it asks whether to plan the build at the end. A
  design with a Build plan can go to `/ship --from` later. `/grill resume` continues one.
- **Ready-made project setup**: `/ship` needs the local markdown tracker. If
  `docs/agents/issue-tracker.md` is missing, run `@setup-matt-pocock-skills` and choose local
  markdown.

## When to step off brigadev

- **The user wants to steer each phase** (approve the spec, drive one ticket at a time) → Matt's
  manual main flow: `@grill-with-docs`, then `@to-spec`, `@to-tickets`, and `@implement` per
  ticket. Same skills `/ship` uses, with the human at every step.
- **No browser, or a quick question** → `@grill-with-docs` in the terminal; `@grill-me` when
  there is no repo at all.
- **A state model or logic question the page cannot answer** → `@prototype`. The grill's
  Visualize already covers "what should this UI look like".
- **After a run that went sideways** → `@retro` in that session, to fix the environment rather
  than the code.
- **Anything else** (bugs, triage, architecture upkeep, research, a project too big for one
  grill): call the skill tool with "ask-matt" and answer from its map. It labels skills with a
  leading slash; in OpenCode the user types them with a leading @ instead.

## Cost and speed

Each kind of work runs as its own agent, and a model profile picks their models. Set it in the
brigadev plugin's entry in `~/.config/opencode/opencode.jsonc`, as
`{ "package": "<brigadev>", "options": { "profile": "<profile>" } }`; a `models` option overrides one
role (`{ "implement": "provider/model" }`). OpenCode reloads it on save.

- `balanced` (default): Opus plans and reviews, Sonnet implements, Haiku explores and copies.
- `max`: Opus everywhere, for a build where mistakes are expensive.
- `cheap`: Sonnet plans, reviews and implements, Haiku for light work.

A profile in the global config applies to every project.
