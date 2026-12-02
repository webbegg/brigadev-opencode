# Build plan

The last round of a grill headed for a build: the human approves the **test seams** and the
**ticket breakdown** on the page, so spec and ticket writing later need no questions. The rules
below are condensed from Matt Pocock's `to-spec` (step 2, seams) and `to-tickets` (vertical
slices and blocking edges); when those skills change, re-sync this file.

## Drafting the seams

Explore the code before asking: the seams are facts you find, then a decision the human makes.

- Prefer **existing seams** to new ones, and the **highest** seam possible: the public interface
  a user of the module touches, tested for external behaviour.
- The fewer seams the better; the ideal number is **one**. Propose a new seam only where no
  existing one reaches the behaviour, and place it as high as it can go.
- Name the prior art: the existing tests that already test through that seam.

## Drafting the tickets

Each ticket is a **tracer bullet**: a narrow but complete vertical slice through every layer the
feature touches (schema, API, UI, tests), demoable or verifiable on its own, and small enough
for one fresh context window.

- Any prefactoring ("make the change easy, then make the easy change") is its own ticket, first.
- Each ticket lists its **blockers**: the tickets that must finish before it can start. Number
  tickets in blockers-first order, so every blocker has a smaller number.
- A wide refactor whose blast radius breaks every caller at once is sequenced
  **expand, migrate in batches, contract**, each its own ticket, instead of a vertical slice.
- Use the glossary's terms in titles and descriptions. No file paths or code beyond names of
  public functions, since they go stale.

## On the page

The page keeps line breaks in a question's `body` but not in option text, so the lists go in
the body and the options carry the verdict.

- **Seams question**: the body lists each proposed seam on its own line with the tests it
  would hold. The options are alternative seam choices (each one line), recommendation first in
  the why. Use `multi: true` only when more than one seam is genuinely needed.
- **Breakdown question**: asked in the round after the seams answer, with `deps` on it. The body
  lists one ticket per line: `N. Title: what it delivers (blocked by: none)` or
  `(blocked by: 1, 2)`. Options: **A** approve this breakdown, **B** too coarse (split further),
  **C** too fine (merge), with no ratings, level `check`, and A recommended.
- Neither question is `durable`.

## Recording it in the design doc

At Finish, add this section after Routine choices, with one to three acceptance criteria per
ticket drafted from the grill's decisions, then run `check-build-plan.mjs` on the doc until it
prints `"ok":true`. The exact shape is what the checker parses:

```markdown
## Build plan

Approved in the grill: seams in q6, breakdown in q7.

### Seams

- **createTodos public interface**: add, setDue, list and overdue are tested through it, as test/todos.test.mjs already does.

### Tickets

1. **Optional due date on add**: a Todo can be created with a Due date and lists it. Blocked by: none.
   - [ ] `add(title, { due })` stores the Due date
   - [ ] `add(title)` still works, with `due: null`
2. **Change a due date**: setDue changes or clears a Due date. Blocked by: 1.
   - [ ] `setDue(id, null)` clears it
3. **Overdue list**: overdue() lists open Todos due before today. Blocked by: 1, 2.
   - [ ] done Todos are never overdue
```
