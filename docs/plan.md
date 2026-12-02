# brigadev plan

brigadev is an automated workflow built on top of [Matt Pocock's skills](https://www.aihero.dev/skills)
with [grill-with-ui](https://github.com/jasonku09/grill-with-ui) as the grilling surface.

## Decisions

| Question | Decision |
| --- | --- |
| What "automated" means | The human decides everything at the start, on the grill page. After Finish the agent runs spec, tickets, build and review on its own, and stops once for human review. |
| Harnesses | OpenCode only. |
| Issue tracker | Local markdown under `.scratch/<feature>/`. |
| Upstreams | Matt's skills (`.agents/skills`, pinned by `skills-lock.json`) and grill-with-ui (`vendor/grill-with-ui`, pinned submodule) stay unmodified. brigadev adds its own skills on top. |

## Target workflow

```
/ship <idea>
 ├─ 1. GRILL on the browser page (human)  grill-with-ui + domain-modeling
 │     rounds, threads, Explore, Visualize
 │     final round: test seams + ticket breakdown   (the last human decisions)
 │     Finish: docs/<slug>-design.md, GLOSSARY.md, docs/adr/*.md
 ├─ 2. SPEC (agent, no questions)         to-spec    → .scratch/<slug>/spec.md
 ├─ 3. TICKETS (agent, no questions)      to-tickets → .scratch/<slug>/issues/NN-*.md
 ├─ 4. BUILD (agent, background)          implement-spec: one subagent per ready ticket,
 │                                        each in its own worktree, driving tdd
 ├─ 5. REVIEW (agent)                     code-review on the integration branch, one fix pass
 └─ 6. BRIEF for the human                pr writes the body; the run stops for human review
```

The seam check from `to-spec` and the breakdown approval from `to-tickets` move onto the grill
page as its final round, so nothing waits on the human between Finish and the final review.
Steps 1 to 3 stay in one context window, as Matt's `ask-matt` recommends.

## How grill-with-ui fits Matt's harness

- It is a browser surface for the `grilling` primitive: same frontier-per-round method, plus
  importance levels, rating chips, per-question threads, Explore and Visualize.
- Its Finish writes `docs/<slug>-design.md` but deliberately skips `GLOSSARY.md` and ADRs. Its
  `durable` flag uses the same three gates as `domain-modeling`'s ADR bar, so durable questions
  map onto ADRs directly.
- Visualize replaces most UI detours through `/prototype`. Logic and state prototypes still use
  `/prototype`.

## Layout

```
brigadev/
  .agents/skills/          Matt's skills, never edited
  vendor/grill-with-ui/    pinned submodule, never edited
  skills/                  brigadev's own skills
    grill-ui-docs/         UI grill + domain-modeling + OpenCode listener
    ship/                  the orchestrator
    ask-brigadev/          router: Matt's map plus where grill-with-ui fits in
  .opencode/
    commands/ship.md       /ship <idea>, /ship resume
    agents/implementer.md  subagent, git push denied
    agents/merger.md
  scripts/ + test/         the parts that can be tested deterministically
  docs/                    this plan and spike results
```

## Phases

0. **Done.** Set up, sandbox project, and three experiments, all passing (see
   [spikes.md](spikes.md)): a background `wait` wakes an idle session, hidden step skills load
   by ID even from inside another skill, and symlinked skill folders are discovered.
1. **Done.** **`grill-ui-docs`**: grill-with-ui + domain-modeling. OpenCode listener (re-armed
   background `wait`, long timeout), glossary updated as each term settles, durable decisions
   exported as ADRs by `skills/grill-ui-docs/scripts/export-adrs.mjs`. Skills are exposed to every
   project through the global OpenCode config. Smoke run in the sandbox: 14/14
   (`scripts/smoke/grill-ui-docs.mjs`).
2. **Done.** **Final grill round**: seams and ticket breakdown as page questions, recorded in the
   design doc under "Build plan" and validated by `skills/grill-ui-docs/scripts/check-build-plan.mjs`.
   `/ship` passes `Build plan: required`; standalone grills ask first. Smoke run with
   `--build-plan` in the sandbox: 17/17.
3. **`/ship` orchestrator**: calls the skill tool with Matt's hidden step skills by ID (proven
   in spike B); phase file `.scratch/<slug>/ship.json` for `/ship resume`; tests and
   typechecks must pass; `code-review` runs top-level (OpenCode allows one subagent level); at
   most 2 fix attempts per ticket, then `ready-for-human`; `git push` and force operations denied.
4. **`ask-brigadev` router and README.**
5. Later: scheduled or event-triggered runs with OpenCode automations (software-factory direction).

## Planned tests

- `export-adrs.mjs`: no durable questions; durable but deferred, reopened or unanswered (skipped);
  numbering continues from the highest existing ADR; slug collisions; Your-call and multi-answer
  questions; rejected options carried over.
- Listener e2e: throwaway `GRILL_HOME`, `serve --detach`, background `wait`, POST `/send`; `wait`
  exits 0 with the send; re-arming with the new `--after` does not replay; idle timeout exits 3.
- Skill references: every skill ID or path named by brigadev's skills exists in the installed set.
- Frontmatter lint, adapted from Matt's `scripts/check-frontmatter.mjs`.

## Risks

- grill-with-ui has one maintainer: pinned submodule, deliberate bumps.
- Matt's skills change: the skill-reference test catches renames on `npx skills update`.
- Long grills use context: grill-with-ui's patch design keeps per-send cost small; compact at
  Finish if needed, since the design doc holds the decisions.
- The automated back half needs broad shell and edit permissions: grant them in the sandbox first.
