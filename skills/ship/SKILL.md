---
name: ship
description: Take an idea from a grill on the page to a reviewed integration branch, with no questions after the grill. Start with an idea, "--from <design doc>", or "resume".
disable-model-invocation: true
---

# ship

The human decides everything up front, in the grill, and reviews once at the end, in the
brief. Between the two a run **never waits for a human**: anything that needs one is recorded
(`ready-for-human`, the brief) and the run moves on.

`$SKILL` is this skill's base directory, and `$STATE` means
`node $SKILL/scripts/ship-state.mjs` with `--slug <slug>`. `.scratch/<slug>/ship.json` is the
source of truth for where the run is: change it through `$STATE` at every step named below,
so `resume` lands in the right place. When `$STATE` refuses a change, the run is out of order:
fix the cause rather than working around the state.

**Who does what.** Each kind of work has its own agent, and the installed model profile sets
each agent's model (the brigadev plugin's `profile` option). You are the plan role: grill, spec,
orchestration. Delegate the rest by agent: `ship-implementer` builds and fixes,
`ship-reviewer` reviews, and `brigadev-light` explores and does the mechanical work.

## Start

1. **Preconditions.** Stop and tell the user when one fails:
   - a git repo with a clean working tree (`git status --porcelain` prints nothing);
   - `docs/agents/issue-tracker.md` describes the local markdown tracker (otherwise tell the
     user to run `@setup-matt-pocock-skills` and choose local markdown; ship supports only that);
   - the project's test command (from `AGENTS.md`, `package.json`, a `Makefile`) passes on the
     current branch, the **base**.
2. **Branch.** Pick a slug (kebab-case, at most four words) and run
   `git switch -c ship/<slug>`. Every artifact of the run lands on this **integration branch**;
   the base is never touched. Ticket branches are `ship/<slug>-tNN`, never `ship/<slug>/...`:
   git cannot create a branch under a name that is already a branch.
3. **Record the run**, by argument:
   - `<idea>`: `$STATE init --topic "<idea>" --base <base> --branch ship/<slug>`, then Grill.
   - `--from <design doc>`: `$STATE init --topic "<topic>" --doc <path> --base <base> --branch ship/<slug>`,
     then Spec. It refuses a doc without a valid Build plan; then tell the user to run
     `@grill-ui-docs` on it first.
   - `resume [slug]`: `$STATE list`, take the unfinished run (ask in one line if several), switch
     to its branch, `$STATE show`, and continue at its phase below.

## 1. Grill

Call the skill tool with "grill-ui-docs", giving it the topic and `Build plan: required`. It
runs on the page until the user presses Finish; the Finish send wakes you, and the run carries
on in that same turn. Then `$STATE advance --to spec --doc <design doc>` and commit the design
doc, glossary, ADRs and `.scratch/<slug>/` on the integration branch ("Design for <slug>").

## 2. Spec

Call the skill tool with "to-spec", with these overrides:

- Its source is the design doc (and the grill, when it is in this context).
- The seams are already approved: use the Build plan's Seams and skip its check with the user.
- Publish to `.scratch/<slug>/spec.md` with `Status: ready-for-agent`, linking the design doc
  and ADRs at the top.

Then `$STATE advance --to tickets`.

## 3. Tickets

Call the skill tool with "to-tickets", with these overrides:

- The breakdown is already approved: it is the Build plan's Tickets. Skip drafting and the
  quiz, and publish exactly those tickets (same numbers, titles, blockers and acceptance
  criteria) with its local template, one file each at `.scratch/<slug>/issues/NN-<title-slug>.md`,
  `NN` the ticket number padded to two digits, each pointing at `spec.md`.
- Publishing is copying, not deciding: hand it to one `brigadev-light` subagent with the design
  doc, `spec.md` and the template as pointers, and wait for its report.

Then `$STATE import-tickets` (it refuses when a file is missing), and commit `.scratch/<slug>/`
("Spec and tickets for <slug>").

## 4. Build

Call the skill tool with "implement-spec" for its method: the tickets are a task graph, fresh
implementers work the ready frontier in parallel, and everything lands on the integration
branch. Run it in OpenCode like this, which replaces its steps 3 to 6 and 9:

1. `$STATE advance --to build`. Its `frontier.ready` lists the tickets to start.
2. **Start each ready ticket**:
   - `git worktree add ../<repo>.worktrees/<slug>/tNN -b ship/<slug>-tNN ship/<slug>`
     (reuse the worktree and branch when they already exist, as on resume);
   - `$STATE ticket --n N --status in-progress`;
   - launch the `ship-implementer` subagent with the [implementer prompt](#implementer-prompt).
   Start every ready ticket at once; each subagent runs in the background with a fresh context.
3. **When an implementer reports**, one at a time, in the main worktree on `ship/<slug>`:
   - `DONE`: `git merge --no-ff ship/<slug>-tNN -m "Merge ticket NN: <title>"`, then run the full
     test command. Green: `$STATE ticket --n N --status done`, set the issue file's `Status:` to
     `done`, and commit it. A conflict: `git merge --abort`. Red: `git revert -m 1 --no-edit HEAD`.
     Either way it counts as a failure, below.
   - `FAILED`, a conflict, or red tests: `$STATE ticket --n N --status failed --note "<why>"`. If
     the ticket is back to `todo`, launch a fresh implementer in the same worktree with the
     note. If it is `ready-for-human`, set its issue file's `Status:` to `ready-for-human` with
     the notes under `## Comments`, and commit.
   - **No reply line** (the subagent ended in error, such as a provider or network failure):
     when its branch has no commits beyond `ship/<slug>`, relaunch it once in the same worktree
     without recording a failure; the ticket stays `in-progress`. A second error in a row, or an
     error after it committed work, is a failure as above, with the error as the note.
   - Then start every ticket newly in `frontier.ready`.
4. Repeat until `frontier.complete`, then `$STATE advance --to review`.

### Implementer prompt

Pass pointers, not pasted content:

> Build ticket NN of the ship run `<slug>`. Work only in the git worktree `<worktree>` (branch
> `ship/<slug>-tNN`, based on the integration branch `ship/<slug>`): give it as the working
> directory of every shell command, and edit files under it by absolute path.
> Ticket: `<abs issue file>`. Spec: `<abs spec.md>`. Design doc: `<abs design doc>` (its Build
> plan names the seams). Glossary and ADRs: `<root>/GLOSSARY.md`, `<root>/docs/adr/`.
> Test command: `<command>`.
> [Retry only: the previous attempt failed: `<note>`.]
>
> 1. Make sure `ship/<slug>` is merged into your branch (`git merge ship/<slug>`).
> 2. Call the skill tool with "tdd" and build the ticket through the Build plan's seams until
>    every acceptance criterion holds.
> 3. Run the full test command until it passes, then commit on your branch with a message
>    naming the ticket.
> 4. Merge `ship/<slug>` into your branch again and re-run the tests.
>
> Reply with one line: `DONE <commit sha> <test summary>` or `FAILED <reason>`.

## 5. Review

Call the skill tool with "code-review": the fixed point is the base, the spec is
`.scratch/<slug>/spec.md`. It runs here because its two reviewers are subagents, and an
implementer cannot launch subagents. Launch both reviewers with the `ship-reviewer` agent.

Send every hard finding, and each judgement call you agree with, to **one** fresh
`ship-implementer` in a new worktree on `ship/<slug>-review-fixes`, with the findings quoted and
the same pointers as a ticket. Merge and test it like a ticket. If it fails twice, keep the
findings for the brief. Then `$STATE advance --to brief`.

## 6. Brief

1. Call the skill tool with "pr" and write the PR body to `.scratch/<slug>/pr.md`.
2. Write `.scratch/<slug>/brief.md`, decision-ready and short: the tickets built; the tickets
   for a human (`forHuman` and `stuck`, with their notes); review findings fixed and left; the
   test command and its result on `ship/<slug>`; how to take it (`git switch <base> && git merge
   ship/<slug>`, or open a PR from `pr.md`) and how to drop it (`git branch -D ship/<slug>`).
3. Remove the ticket worktrees (`git worktree remove`) and delete the merged ticket branches
   (`git branch -d`).
4. `$STATE advance --to done`, commit `.scratch/<slug>/` ("Brief for <slug>"), and print the
   brief's summary with its path.

The run ends here, on `ship/<slug>`: never push, and never merge into the base. That is the
human's call, made from the brief.
