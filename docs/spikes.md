# Phase 0 spike results

Run on 2026-12-02 against OpenCode v2.4.3, Node 24.18.1, grill-with-ui `fc0de40`, in the
sandbox project (`sandbox/`, a separate git repo ignored by brigadev). Each probe ran as a
real OpenCode session created through the local API. The probe scripts are in
[`scripts/spikes/`](../scripts/spikes).

## Summary

| Experiment | Result | Consequence for the plan |
| --- | --- | --- |
| A. A background `wait` wakes an idle session | **Pass** | grill-with-ui runs in OpenCode with a re-armed background `wait` in place of Claude Code's Monitor. Its foreground Wait mode is not needed. |
| B. Loading Matt's hidden (user-invoked) skills | **Pass**, including from inside another skill | `ship` can be a model-invoked skill that calls the skill tool with `to-spec`, `to-tickets` and `implement-spec` directly. No read-the-file fallback is needed. |
| C. Symlinked skill folders are discovered | **Pass** | brigadev's skills and grill-with-ui can be exposed to other projects with symlinks or the `skills` config array. |

## A. Background `wait` as the event source

**Setup.** A grill session with one question, `serve --detach` on loopback. A fresh OpenCode
session was told to run `server.mjs wait --session <s> --after 0 --timeout 600` with the shell
tool's `background: true`, end its turn by replying `WAITING`, and reply `GOT-SEND <seq> <text>`
when notified that the command finished.

**Observed.** The session started the background shell, replied `WAITING` and went idle (the
API reported an `idle` message, outcome `succeeded`). Five seconds later a `POST /send` with
one thread action (exactly what the page sends) returned `{"ok":true,"seq":1}`. The session
woke by itself and replied `GOT-SEND 1 ping-from-page-4417` within about 4 seconds, then went
idle again.

**What `grill-ui-docs` must say (Phase 1).**

- After `serve --detach`, start `wait --after <agent.handled>` as a background shell and end
  the turn. The background completion notification is the Send, and it is user input (the
  same rule as grill-with-ui's "event rule").
- After each handled send, start a new background `wait` with the new `handled`. Exactly one
  waiter per grill session at a time.
- Exit 3 is the idle timeout and also wakes the session. Pass a long `--timeout` (hours, not
  the 480 s default) so idle periods do not cost a model turn every 8 minutes; on exit 3,
  re-arm without saying anything.
- `wait` writes `listener.json`, so the page's "No agent is listening" warning stays accurate.

## B. Hidden skills from commands and skills

A probe skill with `disable-model-invocation: true` held a secret token in its body. Three
routes were tried:

| Route | Result |
| --- | --- |
| Command template: `Load the @hidden-probe skill and follow its instructions.` | Loaded, token returned. |
| Plain user prompt naming the ID, no `@` | Loaded, token returned. |
| A model-visible skill (`chain-probe`) whose body says to call the skill tool with `hidden-probe`; the user only said "Run the chain probe." | Loaded, token returned. |

The model did not see `hidden-probe` in its advertised list but the skill tool accepted the
ID. This matches the OpenCode docs: hiding only removes a skill from the advertised list; it
"remains registered and can still be loaded explicitly by ID". It is a deliberate departure
from Matt's convention that a user-invoked skill is reachable only by the human; brigadev is
OpenCode-only, so it relies on this.

## C. Symlinked skill folders

`sandbox/.opencode/skills/linked-probe` was a symlink to a folder outside the project. The
skill list for the sandbox location included it. The sandbox also lists brigadev's
`.agents/skills`, because OpenCode walks up from the working directory (51 skills: brigadev's
49 plus the two probes).

## Other findings

- **The API's `location[directory]` query must have its slashes URL-encoded.** Unencoded, the
  skill list came back empty; with `--param` the location silently fell back to the home folder.
- **New command files appeared only after `opencode reload`** when the `.opencode/commands`
  folder was created while the location was already loaded. Skills in a new folder were
  picked up without a reload.
- **The sandbox test script needs a glob** on Node 24 (`node --test "test/**/*.test.mjs"`);
  `node --test test/` treats the folder as a single file and fails.
- grill-with-ui keys sessions by git root, so the sandbox's grills live under their own key
  and never mix with brigadev's.
- **The first skill query on a brand-new location returns an empty list**; the next one is
  complete. Seen when checking the global wiring from a fresh folder.
