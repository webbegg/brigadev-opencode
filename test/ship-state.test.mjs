import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createState, advance, importTickets, setTicket, frontier, PHASES } from "../skills/ship/scripts/ship-state.mjs";

const CLI = path.resolve(import.meta.dirname, "../skills/ship/scripts/ship-state.mjs");

const PLAN = `# Priorities

## Build plan

Approved in the grill: seams in q6, breakdown in q7.

### Seams

- **createTodos public interface**: everything is tested through it.

### Tickets

1. **Priority on add**: a Todo has a Priority. Blocked by: none.
   - [ ] defaults to medium
2. **Change a Priority**: setPriority changes it. Blocked by: 1.
   - [ ] changes only that Todo
3. **Filter by Priority**: list filters by it. Blocked by: 1.
   - [ ] filters
4. **Priority report**: counts per Priority. Blocked by: 2, 3.
   - [ ] counts
`;

// A project folder with the design doc and, optionally, one issue file per ticket.
function project({ issues = [1, 2, 3, 4], plan = PLAN } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-state-"));
  fs.mkdirSync(path.join(root, "docs"));
  fs.writeFileSync(path.join(root, "docs/priorities-design.md"), plan);
  fs.mkdirSync(path.join(root, ".scratch/priorities/issues"), { recursive: true });
  for (const n of issues) fs.writeFileSync(path.join(root, `.scratch/priorities/issues/${String(n).padStart(2, "0")}-t${n}.md`), `# ${n}`);
  return root;
}

const read = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");

// A state already in the build phase with all four tickets imported.
function building(root = project()) {
  let s = createState({ slug: "priorities", topic: "Add priorities", doc: "docs/priorities-design.md", phase: "spec", planText: PLAN });
  s = advance(s, "tickets", {});
  s = importTickets(s, { planText: PLAN, issueFiles: fs.readdirSync(path.join(root, ".scratch/priorities/issues")) });
  s = advance(s, "build", { base: "main", branch: "ship/priorities" });
  return s;
}

describe("createState", () => {
  test("starts in the grill phase with no tickets", () => {
    const s = createState({ slug: "priorities", topic: "Add priorities" });
    assert.equal(s.phase, "grill");
    assert.deepEqual(s.tickets, []);
    assert.equal(s.maxAttempts, 2);
  });

  test("rejects a slug that is not lowercase kebab-case", () => {
    assert.throws(() => createState({ slug: "Priorities!", topic: "t" }), /slug/);
    assert.throws(() => createState({ slug: "../escape", topic: "t" }), /slug/);
  });

  test("starting at spec (an existing design doc) requires a valid Build plan", () => {
    assert.throws(() => createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: "# no plan" }), /Build plan/);
    assert.equal(createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN }).phase, "spec");
  });

  test("only grill or spec are valid starting phases", () => {
    assert.throws(() => createState({ slug: "p", topic: "t", phase: "build" }), /start at grill or spec/);
  });
});

describe("advance", () => {
  test("phases move one step at a time, in order", () => {
    assert.deepEqual(PHASES, ["grill", "spec", "tickets", "build", "review", "brief", "done"]);
    const s = createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN });
    assert.throws(() => advance(s, "build", {}), /from spec to build: next is tickets/);
    assert.throws(() => advance(s, "grill", {}), /from spec to grill: next is tickets/);
  });

  test("advancing to the current phase is a no-op, so a resumed run can repeat it", () => {
    const s = createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN });
    assert.deepEqual(advance(s, "spec", {}), s);
  });

  test("leaving the grill needs the design doc and a valid Build plan", () => {
    const s = createState({ slug: "p", topic: "t" });
    assert.throws(() => advance(s, "spec", {}), /design doc/);
    assert.throws(() => advance(s, "spec", { doc: "d.md", planText: "# nothing" }), /Build plan/);
    const next = advance(s, "spec", { doc: "d.md", planText: PLAN });
    assert.equal(next.phase, "spec");
    assert.equal(next.doc, "d.md");
  });

  test("entering build needs imported tickets and an integration branch", () => {
    let s = createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN });
    s = advance(s, "tickets", {});
    assert.throws(() => advance(s, "build", { base: "main", branch: "ship/p" }), /no tickets imported/);
    s = importTickets(s, { planText: PLAN, issueFiles: ["01-a.md", "02-b.md", "03-c.md", "04-d.md"] });
    assert.throws(() => advance(s, "build", {}), /integration branch/);
    assert.equal(advance(s, "build", { base: "main", branch: "ship/p" }).branch, "ship/p");
  });

  test("leaving build needs every ticket finished, handed to a human, or stuck behind one", () => {
    let s = building();
    assert.throws(() => advance(s, "review", {}), /tickets still to build: 1, 2, 3, 4/);
    for (const n of [1, 2, 3, 4]) s = setTicket(setTicket(s, n, "in-progress"), n, "done");
    assert.equal(advance(s, "review", {}).phase, "review");
  });

  test("records when each phase started", () => {
    const s = advance(createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN }), "tickets", {});
    assert.deepEqual(s.history.map((h) => h.phase), ["spec", "tickets"]);
    assert.ok(s.history.every((h) => !Number.isNaN(Date.parse(h.at))));
  });
});

describe("importTickets", () => {
  const ready = () => advance(createState({ slug: "p", topic: "t", phase: "spec", doc: "d.md", planText: PLAN }), "tickets", {});

  test("takes the tickets from the Build plan and links each to its issue file", () => {
    const s = importTickets(ready(), { planText: PLAN, issueFiles: ["03-c.md", "01-a.md", "notes.md", "02-b.md", "04-d.md"] });
    assert.deepEqual(s.tickets.map((t) => [t.n, t.file, t.blockedBy, t.status, t.attempts]), [
      [1, "01-a.md", [], "todo", 0],
      [2, "02-b.md", [1], "todo", 0],
      [3, "03-c.md", [1], "todo", 0],
      [4, "04-d.md", [2, 3], "todo", 0],
    ]);
  });

  test("fails, naming them, when issue files are missing", () => {
    assert.throws(() => importTickets(ready(), { planText: PLAN, issueFiles: ["01-a.md", "03-c.md"] }), /no issue file for tickets 2, 4/);
  });

  test("fails when two issue files share a ticket number", () => {
    assert.throws(() => importTickets(ready(), { planText: PLAN, issueFiles: ["01-a.md", "01-b.md", "02-b.md", "03-c.md", "04-d.md"] }), /two issue files for ticket 1/);
  });

  test("only runs in the tickets phase, and only once", () => {
    const files = ["01-a.md", "02-b.md", "03-c.md", "04-d.md"];
    assert.throws(() => importTickets(createState({ slug: "p", topic: "t" }), { planText: PLAN, issueFiles: files }), /tickets phase/);
    const once = importTickets(ready(), { planText: PLAN, issueFiles: files });
    assert.throws(() => importTickets(once, { planText: PLAN, issueFiles: files }), /already imported/);
  });

  test("an invalid Build plan is refused", () => {
    assert.throws(() => importTickets(ready(), { planText: "# no plan", issueFiles: [] }), /Build plan/);
  });
});

describe("frontier and ticket transitions", () => {
  test("at the start only tickets without blockers are ready", () => {
    assert.deepEqual(frontier(building()), { ready: [1], inProgress: [], done: [], forHuman: [], stuck: [], complete: false });
  });

  test("finishing a ticket readies the tickets it unblocked, and a ticket waits for all its blockers", () => {
    let s = setTicket(setTicket(building(), 1, "in-progress"), 1, "done");
    assert.deepEqual(frontier(s).ready, [2, 3]);
    s = setTicket(setTicket(s, 2, "in-progress"), 2, "done");
    assert.deepEqual(frontier(s).ready, [3]);
    s = setTicket(setTicket(s, 3, "in-progress"), 3, "done");
    assert.deepEqual(frontier(s).ready, [4]);
  });

  test("a ticket cannot start before its blockers are done", () => {
    assert.throws(() => setTicket(building(), 2, "in-progress"), /ticket 2 is not ready: blocked by 1/);
  });

  test("starting a ticket already in progress is allowed, so resume can relaunch it", () => {
    const s = setTicket(building(), 1, "in-progress");
    assert.equal(setTicket(s, 1, "in-progress").tickets[0].status, "in-progress");
  });

  test("only an in-progress ticket can be done or failed", () => {
    assert.throws(() => setTicket(building(), 1, "done"), /ticket 1 is todo, not in-progress/);
    assert.throws(() => setTicket(building(), 1, "failed"), /ticket 1 is todo, not in-progress/);
  });

  test("a failure counts an attempt, keeps the note, and returns the ticket to the frontier", () => {
    const s = setTicket(setTicket(building(), 1, "in-progress"), 1, "failed", "tests red on the integration branch");
    assert.deepEqual([s.tickets[0].status, s.tickets[0].attempts, s.tickets[0].notes], ["todo", 1, ["tests red on the integration branch"]]);
    assert.deepEqual(frontier(s).ready, [1]);
  });

  test("the attempt cap hands the ticket to a human and strands everything behind it", () => {
    let s = building();
    for (let i = 0; i < 2; i++) s = setTicket(setTicket(s, 1, "in-progress"), 1, "failed", `try ${i + 1}`);
    assert.equal(s.tickets[0].status, "ready-for-human");
    assert.deepEqual(frontier(s), { ready: [], inProgress: [], done: [], forHuman: [1], stuck: [2, 3, 4], complete: true });
  });

  test("a stuck branch does not stop independent tickets", () => {
    let s = setTicket(setTicket(building(), 1, "in-progress"), 1, "done");
    for (let i = 0; i < 2; i++) s = setTicket(setTicket(s, 2, "in-progress"), 2, "failed");
    const f = frontier(s);
    assert.deepEqual([f.ready, f.forHuman, f.stuck, f.complete], [[3], [2], [4], false]);
  });

  test("tickets only move during the build phase", () => {
    let s = building();
    for (const n of [1, 2, 3, 4]) s = setTicket(setTicket(s, n, "in-progress"), n, "done");
    s = advance(s, "review", {});
    assert.throws(() => setTicket(s, 1, "in-progress"), /build phase/);
  });

  test("an unknown ticket or status is an error", () => {
    assert.throws(() => setTicket(building(), 9, "in-progress"), /no ticket 9/);
    assert.throws(() => setTicket(building(), 1, "finished"), /unknown status finished/);
  });
});

describe("CLI", () => {
  const run = (root, ...a) => spawnSync(process.execPath, [CLI, ...a, "--project", root], { encoding: "utf8" });
  const ok = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };

  test("a run from an existing design doc, through to review, persists across invocations", () => {
    const root = project();
    ok(run(root, "init", "--slug", "priorities", "--topic", "Add priorities", "--doc", "docs/priorities-design.md"));
    assert.equal(JSON.parse(read(root, ".scratch/priorities/ship.json")).phase, "spec");
    ok(run(root, "advance", "--slug", "priorities", "--to", "tickets"));
    const imported = ok(run(root, "import-tickets", "--slug", "priorities"));
    assert.equal(imported.tickets.length, 4);
    const started = ok(run(root, "advance", "--slug", "priorities", "--to", "build", "--base", "main", "--branch", "ship/priorities"));
    assert.deepEqual(started.frontier.ready, [1]);
    for (const n of ["1", "2", "3", "4"]) {
      ok(run(root, "ticket", "--slug", "priorities", "--n", n, "--status", "in-progress"));
      ok(run(root, "ticket", "--slug", "priorities", "--n", n, "--status", "done"));
    }
    const shown = ok(run(root, "show", "--slug", "priorities"));
    assert.equal(shown.frontier.complete, true);
    assert.equal(ok(run(root, "advance", "--slug", "priorities", "--to", "review")).phase, "review");
  });

  test("init can record the base and integration branch, and the build then needs neither again", () => {
    const root = project();
    const s = ok(run(root, "init", "--slug", "priorities", "--topic", "t", "--doc", "docs/priorities-design.md", "--base", "main", "--branch", "ship/priorities"));
    assert.deepEqual([s.base, s.branch], ["main", "ship/priorities"]);
    ok(run(root, "advance", "--slug", "priorities", "--to", "tickets"));
    ok(run(root, "import-tickets", "--slug", "priorities"));
    assert.equal(ok(run(root, "advance", "--slug", "priorities", "--to", "build")).phase, "build");
  });

  test("init without --doc starts at the grill, and init twice is refused", () => {
    const root = project();
    assert.equal(ok(run(root, "init", "--slug", "priorities", "--topic", "t")).phase, "grill");
    const again = run(root, "init", "--slug", "priorities", "--topic", "t");
    assert.equal(again.status, 1);
    assert.match(again.stderr, /^ship-state: .*already exists/);
  });

  test("advance from the grill reads the doc given with --doc", () => {
    const root = project();
    ok(run(root, "init", "--slug", "priorities", "--topic", "t"));
    assert.equal(ok(run(root, "advance", "--slug", "priorities", "--to", "spec", "--doc", "docs/priorities-design.md")).doc, "docs/priorities-design.md");
  });

  test("a refused transition exits 1 with a one-line error and leaves ship.json untouched", () => {
    const root = project();
    ok(run(root, "init", "--slug", "priorities", "--topic", "t", "--doc", "docs/priorities-design.md"));
    const before = read(root, ".scratch/priorities/ship.json");
    const r = run(root, "advance", "--slug", "priorities", "--to", "build");
    assert.equal(r.status, 1);
    assert.equal(r.stderr.trim().split("\n").length, 1);
    assert.equal(read(root, ".scratch/priorities/ship.json"), before);
  });

  test("show on a missing or corrupt ship.json is a one-line error", () => {
    const root = project();
    assert.match(run(root, "show", "--slug", "priorities").stderr, /no ship run for priorities/);
    fs.writeFileSync(path.join(root, ".scratch/priorities/ship.json"), "{not json");
    const r = run(root, "show", "--slug", "priorities");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ship\.json is not valid JSON/);
  });

  test("list prints every ship run in the project with its phase", () => {
    const root = project();
    ok(run(root, "init", "--slug", "priorities", "--topic", "t"));
    const listed = ok(run(root, "list"));
    assert.deepEqual(listed.runs.map((r) => [r.slug, r.phase]), [["priorities", "grill"]]);
  });
});
