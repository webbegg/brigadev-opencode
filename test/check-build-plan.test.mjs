import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseBuildPlan } from "../skills/grill-ui-docs/scripts/check-build-plan.mjs";

const CLI = path.resolve(import.meta.dirname, "../skills/grill-ui-docs/scripts/check-build-plan.mjs");

const VALID = `# Add due dates to todos

Summary paragraph.

## Routine choices

- q2: something.

## Build plan

Approved in the grill: seams in q6, breakdown in q7.

### Seams

- **createTodos public interface**: add, setDue, list and overdue are tested through it, like test/todos.test.mjs.

### Tickets

1. **Optional due date on add**: a Todo can be created with a Due date and lists it. Blocked by: none.
   - [ ] \`add(title, { due })\` stores the Due date
   - [ ] \`add(title)\` still works with \`due: null\`
2. **Change a due date**: setDue changes or clears a Due date. Blocked by: 1.
   - [ ] \`setDue(id, null)\` clears it
3. **Overdue list**: overdue() lists open Todos due before today. Blocked by: 1, 2.
   - [ ] done Todos are never overdue

## Risks

- None.
`;

const plan = (text) => parseBuildPlan(text);
const errorsOf = (text) => plan(text).errors.join("\n");
const replace = (from, to) => VALID.replace(from, to);

describe("parseBuildPlan: a valid plan", () => {
  test("parses seams and tickets with blockers and criteria", () => {
    const r = plan(VALID);
    assert.deepEqual(r.errors, []);
    assert.equal(r.ok, true);
    assert.deepEqual(r.seams, [{ name: "createTodos public interface", detail: "add, setDue, list and overdue are tested through it, like test/todos.test.mjs." }]);
    assert.deepEqual(r.tickets.map((t) => [t.n, t.title, t.blockedBy]), [
      [1, "Optional due date on add", []],
      [2, "Change a due date", [1]],
      [3, "Overdue list", [1, 2]],
    ]);
    assert.equal(r.tickets[0].delivers, "a Todo can be created with a Due date and lists it.");
    assert.deepEqual(r.tickets[0].criteria, ["`add(title, { due })` stores the Due date", "`add(title)` still works with `due: null`"]);
  });

  test("the section ends at the next level-2 heading", () => {
    const r = plan(VALID.replace("## Risks\n\n- None.", "## Risks\n\n4. **Not a ticket**: outside the plan. Blocked by: none."));
    assert.equal(r.ok, true);
    assert.equal(r.tickets.length, 3);
  });

  test("a top-level heading after the plan also ends it", () => {
    const r = plan(VALID.replace("## Risks\n\n- None.", "# Appendix\n\n4. **Not a ticket**: outside the plan. Blocked by: none."));
    assert.equal(r.ok, true, r.errors.join());
    assert.equal(r.tickets.length, 3);
  });

  test("CRLF line endings parse the same", () => {
    assert.deepEqual(plan(VALID.replace(/\n/g, "\r\n")).tickets, plan(VALID).tickets);
  });

  test("'None' is accepted in any case, and a colon inside a bold title is kept", () => {
    const r = plan(replace("1. **Optional due date on add**: a Todo can be created with a Due date and lists it. Blocked by: none.",
      "1. **Due dates: optional on add**: a Todo can be created with a Due date. Blocked by: None."));
    assert.equal(r.ok, true, r.errors.join());
    assert.equal(r.tickets[0].title, "Due dates: optional on add");
  });
});

describe("parseBuildPlan: structural errors", () => {
  test("no Build plan section", () => {
    const r = plan("# Design\n\n## Routine choices\n\n- a\n");
    assert.equal(r.ok, false);
    assert.match(errorsOf("# Design\n"), /no "## Build plan" section/);
  });

  test("missing or empty Seams", () => {
    assert.match(errorsOf(replace(/### Seams\n\n- \*\*createTodos[^\n]*\n\n/, "")), /no "### Seams"/);
    assert.match(errorsOf(replace(/- \*\*createTodos[^\n]*\n/, "")), /Seams lists no seam/);
  });

  test("missing or empty Tickets", () => {
    const noTickets = VALID.replace(/### Tickets[\s\S]*?(?=## Risks)/, "");
    assert.match(errorsOf(noTickets), /no "### Tickets"/);
    const empty = VALID.replace(/(### Tickets\n\n)[\s\S]*?(?=## Risks)/, "$1");
    assert.match(errorsOf(empty), /Tickets lists no ticket/);
  });

  test("a numbered line that is not a well-formed ticket is reported with its line number", () => {
    const text = replace("2. **Change a due date**: setDue changes or clears a Due date. Blocked by: 1.", "2. Change a due date, blocked by 1");
    const r = plan(text);
    assert.equal(r.ok, false);
    const line = text.split("\n").findIndex((l) => l.startsWith("2. Change")) + 1;
    assert.match(errorsOf(text), new RegExp(`line ${line}: .*not a well-formed ticket`));
  });

  test("a seam line that is not '- **name**: detail' is reported", () => {
    assert.match(errorsOf(replace("- **createTodos public interface**: add", "- createTodos public interface: add")), /not a well-formed seam/);
  });
});

describe("parseBuildPlan: numbering and blocking edges", () => {
  test("numbers must run 1..n without gaps or repeats", () => {
    assert.match(errorsOf(replace("3. **Overdue list**", "4. **Overdue list**").replace("Blocked by: 1, 2.", "Blocked by: 1.")), /ticket 4 should be numbered 3/);
    assert.match(errorsOf(replace("2. **Change a due date**", "1. **Change a due date**").replace("Blocked by: 1, 2.", "Blocked by: 1.")), /ticket 1 should be numbered 2/);
  });

  test("a ticket blocked by itself is an error", () => {
    assert.match(errorsOf(replace("setDue changes or clears a Due date. Blocked by: 1.", "setDue changes or clears a Due date. Blocked by: 2.")), /ticket 2 is blocked by itself/);
  });

  test("a blocker listed later is an error, which also rules out cycles", () => {
    const cyc = replace("a Todo can be created with a Due date and lists it. Blocked by: none.", "a Todo can be created with a Due date and lists it. Blocked by: 2.");
    assert.match(errorsOf(cyc), /ticket 1 is blocked by 2, which comes later/);
  });

  test("a blocker that does not exist is an error", () => {
    assert.match(errorsOf(replace("Blocked by: 1, 2.", "Blocked by: 1, 9.")), /ticket 3 is blocked by 9, which does not exist/);
  });

  test("a repeated blocker is reported once as a duplicate", () => {
    assert.match(errorsOf(replace("Blocked by: 1, 2.", "Blocked by: 1, 1.")), /ticket 3 lists blocker 1 twice/);
  });

  test("every ticket needs at least one acceptance criterion", () => {
    assert.match(errorsOf(replace("   - [ ] `setDue(id, null)` clears it\n", "")), /ticket 2 has no acceptance criteria/);
  });

  test("an empty criterion is not a criterion", () => {
    assert.match(errorsOf(replace("   - [ ] `setDue(id, null)` clears it", "   - [ ] ")), /ticket 2 has no acceptance criteria/);
  });
});

describe("CLI", () => {
  const write = (text) => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "build-plan-")), "design.md");
    fs.writeFileSync(f, text);
    return f;
  };
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: "utf8" });

  test("a valid plan exits 0 and prints the parsed plan as one JSON line", () => {
    const r = run(write(VALID));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim().split("\n").length, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.tickets.length, 3);
  });

  test("an invalid plan exits 1 and still prints the errors as JSON", () => {
    const r = run(write("# Design\n"));
    assert.equal(r.status, 1);
    assert.equal(JSON.parse(r.stdout).ok, false);
  });

  test("a missing file or argument exits 2 with a one-line error", () => {
    const missing = run(path.join(os.tmpdir(), "no-such-design.md"));
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /^check-build-plan: cannot read/);
    assert.equal(run().status, 2);
  });
});
