---
name: grill-ui-docs
description: Grill an idea on the grill-with-ui browser page while keeping GLOSSARY.md and ADRs up to date. Start with a topic, or "resume".
disable-model-invocation: true
---

# grill-ui-docs

A grill-with-ui interview that leaves domain-modeling's paper trail: `GLOSSARY.md` grows as
terms settle, and every durable decision becomes an ADR at Finish. Built for OpenCode.

Call the skill tool twice, for "grill-with-ui" and "domain-modeling". Run the grill exactly as
grill-with-ui says (Start, Resume, Handling a send, Interview method, Visualize, Finish), with
domain-modeling's discipline underneath. The three sections below **override** both skills
where they overlap.

`$GRILL` is grill-with-ui's base directory and `$SKILL` is this skill's, both as reported when
the skill loads.

## Listening in OpenCode

This replaces grill-with-ui's Persistent Monitor and Wait mode. OpenCode notifies the session
when a background shell command exits, even after the turn has ended, so a background `wait`
is the event source. Keep **exactly one** armed waiter per grill.

- **Start the server** with `node $GRILL/server.mjs serve --session <session> --detach --open`
  (drop `--open` on Resume and with `--lan`), then verify it with `url` as grill-with-ui says.
- **Arm** with the shell tool, `background: true`:
  `node $GRILL/server.mjs wait --session <session> --after <agent.handled> --timeout 21600`.
  Use the `handled` from your last patch. Then end the turn.
- **A notification that the waiter exited 0 is a Send.** Its output line is user input under
  grill-with-ui's event rule: act on it in that turn. First run
  `node $GRILL/server.mjs pending --session <session>` and handle every line it prints, in
  order, in one patch whose `agent.handled` is the last seq. Then arm again with that
  `handled` and end the turn.
- **Exit 3 is the idle timeout.** Arm again and end the turn without commentary.
- **Any other exit**: read `<session>/serve.log`. If the server is gone, restart `serve --detach`
  without `--open` and arm again. Otherwise tell the user the listener is inactive and their
  sends will queue until resume.
- A Visualize draw subagent's completion, or terminal input, is handled as grill-with-ui says;
  the armed waiter keeps running, so leave it armed. Launch draw subagents with the `general`
  agent; OpenCode starts every subagent with a fresh context window.
- **Stop listening** at the end of Finish: kill the server's `pid` from `<session>/server.json`
  and leave the waiter unarmed. A page Finish arrives as a send, so its waiter has already
  exited; only a Finish typed in the terminal leaves one to kill (`pid` in `<session>/listener.json`).

## The domain model during the grill

- **Before round 1**, read `GLOSSARY.md` (or `GLOSSARY-MAP.md` and the context the topic belongs
  to) and the ADRs touching the topic. Seed the round-1 patch's `terms` with the glossary terms
  the topic uses, copying their definition and Avoid list, so the page speaks the glossary.
- **Challenge on the page.** When an answer or thread message uses a word that conflicts with
  the glossary or is overloaded, say so in that question's thread, quoting the glossary. When
  settling it is a real choice, add a question whose options are the candidate terms, with a
  concrete edge-case scenario in its body. When a decision contradicts an existing ADR, name
  the ADR in the question's body.
- **When a term settles**, patch it into `terms` and update `GLOSSARY.md` in the same turn,
  following domain-modeling's glossary format. Domain terms only: implementation vocabulary
  stays in the design doc's Terms section.
- **ADRs wait for Finish.** Mark a decision `durable: true` when it passes domain-modeling's
  three gates (grill-with-ui's durable gates are the same). An answer can still be reopened
  until Finish, so write no ADR mid-grill.

## Finish

Run grill-with-ui's Finish, adding these steps after writing the design doc (its step 1) and
before patching `finished` (its step 2):

1. **Export the ADRs**: `node $SKILL/scripts/export-adrs.mjs --session <session>`. Add
   `--adr-dir <path>` when the topic lives in a context with its own `docs/adr/`. It prints one
   JSON line: `created`, `updated`, `skipped`, `needsWhy`. Running it twice updates the same files.
2. **Fill every `needsWhy` ADR.** Those are decisions where the user chose against the
   recommendation; replace the `<!-- why: ... -->` comment with their reason, taken from that
   question's thread or free-text answer. When neither records a reason, write that the user
   chose it over the recommendation without recording why.
3. **Hold each created ADR to domain-modeling's bar** and delete any that fails it.
4. **Link them.** In the design doc's Locked decisions, link each decision to its ADR file, and
   make its Terms section agree with `GLOSSARY.md`.

Done when every durable, answered question has an ADR with a real why or a stated absence of
one, `GLOSSARY.md` holds every settled domain term, and the design doc links both. The final
terminal line names the design doc, the ADRs and the glossary changes.
