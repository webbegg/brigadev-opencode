import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { planAdrs, slugify } from "../skills/grill-ui-docs/scripts/export-adrs.mjs";

const CLI = path.resolve(import.meta.dirname, "../skills/grill-ui-docs/scripts/export-adrs.mjs");
const SESSION = "20261202-181331";

const rated = (ux, correct, risk, cost) => ({ ux, correct, risk, cost });

// A durable question answered by accepting the recommendation; override fields per test.
function question(overrides = {}) {
  return {
    id: "q1",
    round: 1,
    title: "Where do staged answers live?",
    body: "Staged answers must survive a reload.",
    level: "careful",
    levelReason: "high stakes, close call",
    options: [
      { k: "A", text: "In the session folder", ratings: rated("good", "good", "mixed", "good") },
      { k: "B", text: "In localStorage", ratings: rated("mixed", "poor", "poor", "good") },
    ],
    rec: { option: "A", why: "The session folder survives a second browser." },
    status: "answered",
    durable: true,
    answer: { kind: "accept" },
    thread: [],
    ...overrides,
  };
}

const state = (questions) => ({ topic: "t", questions });
const plan = (questions, existing = []) => planAdrs({ state: state(questions), sessionId: SESSION, existing });

describe("planAdrs: which questions become ADRs", () => {
  test("no durable questions produce no files and no skips", () => {
    const r = plan([question({ durable: false }), question({ id: "q2", durable: false, status: "open", answer: undefined })]);
    assert.deepEqual(r.files, []);
    assert.deepEqual(r.skipped, []);
  });

  test("a durable question that is not answered is skipped with its status as the reason", () => {
    const r = plan([
      question({ id: "q1", status: "deferred", answer: undefined }),
      question({ id: "q2", status: "open", answer: undefined }),
      question({ id: "q3", status: "reopened", answer: null }),
    ]);
    assert.deepEqual(r.files, []);
    assert.deepEqual(r.skipped.map((s) => [s.q, s.reason]), [
      ["q1", "deferred"],
      ["q2", "open"],
      ["q3", "reopened"],
    ]);
  });

  test("answered status without an answer object is skipped, not crashed on", () => {
    const r = plan([question({ answer: undefined })]);
    assert.deepEqual(r.files, []);
    assert.equal(r.skipped[0].reason, "answered but no answer recorded");
  });

  test("an answer naming an option that does not exist is skipped, not crashed on", () => {
    const r = plan([question({ answer: { kind: "option", option: "Z" } })]);
    assert.deepEqual(r.files, []);
    assert.match(r.skipped[0].reason, /unknown option Z/);
  });
});

describe("planAdrs: numbering and file names", () => {
  test("the first ADR in an empty folder is 0001 with a slug of the title", () => {
    const [f] = plan([question()]).files;
    assert.equal(f.name, "0001-where-do-staged-answers-live.md");
    assert.equal(f.action, "create");
  });

  test("numbering continues after the highest existing ADR and ignores other files", () => {
    const existing = [
      { name: "0003-old.md", content: "# Old" },
      { name: "0007-newer.md", content: "# Newer" },
      { name: "README.md", content: "index" },
      { name: "draft-0099.md", content: "not numbered at the start" },
    ];
    const [f] = plan([question()], existing).files;
    assert.match(f.name, /^0008-/);
  });

  test("ADRs are numbered by round, then natural question id order", () => {
    const r = plan([
      question({ id: "q10", round: 2, title: "Ten" }),
      question({ id: "q2", round: 2, title: "Two" }),
      question({ id: "q5", round: 1, title: "Five" }),
    ]);
    assert.deepEqual(r.files.map((f) => f.name), ["0001-five.md", "0002-two.md", "0003-ten.md"]);
  });

  test("two questions with the same title get distinct numbers, so neither overwrites the other", () => {
    const r = plan([question({ id: "q1" }), question({ id: "q2" })]);
    assert.equal(new Set(r.files.map((f) => f.name)).size, 2);
  });
});

describe("planAdrs: re-running Finish", () => {
  test("an ADR already exported from the same session and question is updated in place", () => {
    const first = plan([question()]).files[0];
    const existing = [{ name: "0004-renamed-by-hand.md", content: first.content }];
    const r = plan([question({ rec: { option: "A", why: "A new reason." } }), question({ id: "q2", title: "Another" })], existing);
    assert.deepEqual(r.files.map((f) => [f.name, f.action]), [
      ["0004-renamed-by-hand.md", "update"],
      ["0005-another.md", "create"],
    ]);
    assert.match(r.files[0].content, /A new reason\./);
  });

  test("the same question id from a different session is a new ADR", () => {
    const fromOtherSession = planAdrs({ state: state([question()]), sessionId: "20260101-000000", existing: [] }).files[0];
    const r = plan([question()], [{ name: "0001-x.md", content: fromOtherSession.content }]);
    assert.deepEqual(r.files.map((f) => [f.name, f.action]), [["0002-where-do-staged-answers-live.md", "create"]]);
  });

  test("q1 does not match an existing marker for q10", () => {
    const q10 = plan([question({ id: "q10" })]).files[0];
    const r = plan([question({ id: "q1" })], [{ name: "0001-x.md", content: q10.content }]);
    assert.equal(r.files[0].action, "create");
  });
});

describe("planAdrs: content", () => {
  test("an accepted recommendation records the decision, the why, the marker and the considered options", () => {
    const { content } = plan([question()]).files[0];
    assert.match(content, /^# Where do staged answers live\?\n/);
    assert.match(content, new RegExp(`<!-- grill-with-ui: session ${SESSION}, question q1 -->`));
    assert.match(content, /Staged answers must survive a reload\./);
    assert.match(content, /We decided: \*\*In the session folder\*\*\./);
    assert.match(content, /The session folder survives a second browser\./);
    assert.match(content, /## Considered Options/);
    assert.match(content, /- \*\*A: In the session folder\*\* \(chosen; ux good, correct good, risk mixed, cost good\)/);
    assert.match(content, /- B: In localStorage \(ux mixed, correct poor, risk poor, cost good\)/);
    assert.equal(plan([question()]).files[0].needsWhy, false);
  });

  test("picking the recommended letter explicitly counts as accepting it", () => {
    const f = plan([question({ answer: { kind: "option", option: "A" } })]).files[0];
    assert.equal(f.needsWhy, false);
    assert.match(f.content, /The session folder survives a second browser\./);
  });

  test("choosing against the recommendation leaves a why placeholder and records what was recommended", () => {
    const f = plan([question({ answer: { kind: "option", option: "B" } })]).files[0];
    assert.equal(f.needsWhy, true);
    assert.match(f.content, /We decided: \*\*In localStorage\*\*\./);
    assert.match(f.content, /<!-- why: /);
    assert.match(f.content, /recommended A \(In the session folder\)/);
    assert.match(f.content, /- \*\*B: In localStorage\*\* \(chosen;/);
    assert.doesNotMatch(f.content, /- \*\*A:/);
  });

  test("a multi question accepted as recommended lists every chosen option", () => {
    const f = plan([question({
      multi: true,
      options: [{ k: "A", text: "Email" }, { k: "B", text: "SMS" }, { k: "C", text: "Push" }],
      rec: { options: ["A", "C"], why: "Both are free to send." },
      answer: { kind: "accept", options: ["A", "C"] },
    })]).files[0];
    assert.match(f.content, /We decided: \*\*Email; Push\*\*\./);
    assert.match(f.content, /- \*\*A: Email\*\* \(chosen\)/);
    assert.match(f.content, /- B: SMS\n/);
    assert.equal(f.needsWhy, false);
  });

  test("a multi answer whose set differs from the recommendation needs a why, regardless of order", () => {
    const base = {
      multi: true,
      options: [{ k: "A", text: "Email" }, { k: "B", text: "SMS" }, { k: "C", text: "Push" }],
      rec: { options: ["A", "C"], why: "Both are free." },
    };
    assert.equal(plan([question({ ...base, answer: { kind: "option", options: ["C", "A"] } })]).files[0].needsWhy, false);
    assert.equal(plan([question({ ...base, answer: { kind: "option", options: ["A", "B"] } })]).files[0].needsWhy, true);
  });

  test("a free-text answer is the decision, every option is a considered option and none is chosen", () => {
    const f = plan([question({ answer: { kind: "text", text: "Both, mirrored" } })]).files[0];
    assert.match(f.content, /We decided: \*\*Both, mirrored\*\*\./);
    assert.doesNotMatch(f.content, /chosen/);
    assert.match(f.content, /- A: In the session folder/);
    assert.equal(f.needsWhy, true);
  });

  test("a question with no options and a text recommendation omits Considered Options", () => {
    const f = plan([question({ options: [], rec: { text: "Ship it behind a flag", why: "Reversible." } })]).files[0];
    assert.match(f.content, /We decided: \*\*Ship it behind a flag\*\*\. Reversible\./);
    assert.doesNotMatch(f.content, /Considered Options/);
  });

  test("a Your-call question has no ratings and still exports", () => {
    const f = plan([question({
      level: "yours",
      options: [{ k: "A", text: "brigadev" }, { k: "B", text: "kitchen" }],
      rec: { option: "A", why: "Shorter." },
    })]).files[0];
    assert.match(f.content, /- \*\*A: brigadev\*\* \(chosen\)/);
    assert.match(f.content, /- B: kitchen\n/);
  });

  test("a title with line breaks becomes a one-line heading", () => {
    const f = plan([question({ title: "Where do\nstaged   answers live?" })]).files[0];
    assert.match(f.content, /^# Where do staged answers live\?\n/);
  });

  test("the scaffold adds no em-dashes of its own", () => {
    const f = plan([question({ answer: { kind: "option", option: "B" } })]).files[0];
    assert.doesNotMatch(f.content, /\u2014/);
  });
});

describe("slugify", () => {
  test("lowercases, strips accents and punctuation, and joins words with hyphens", () => {
    assert.equal(slugify("Café: who owns the retry budget?"), "cafe-who-owns-the-retry-budget");
  });

  test("cuts long titles at a word boundary", () => {
    const s = slugify("one two three four five six seven eight nine ten eleven twelve thirteen");
    assert.ok(s.length <= 50, s);
    assert.doesNotMatch(s, /-$/);
    assert.ok("one-two-three-four-five-six-seven-eight-nine-ten-eleven".startsWith(s), s);
  });

  test("falls back to 'decision' when nothing usable is left", () => {
    assert.equal(slugify("???"), "decision");
    assert.equal(slugify(""), "decision");
  });
});

describe("CLI", () => {
  function tmpProject(questions) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "export-adrs-"));
    const session = path.join(root, "grill-home", SESSION);
    fs.mkdirSync(session, { recursive: true });
    const project = path.join(root, "project");
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(session, "state.json"), JSON.stringify({ ...state(questions), project }));
    return { session, project };
  }
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });

  test("writes ADRs into docs/adr, creating it, and a second run updates instead of duplicating", () => {
    const { session, project } = tmpProject([question(), question({ id: "q2", title: "Second" })]);
    const first = run("--session", session);
    assert.equal(first.status, 0, first.stderr);
    const summary = JSON.parse(first.stdout);
    assert.deepEqual(summary.created, ["docs/adr/0001-where-do-staged-answers-live.md", "docs/adr/0002-second.md"]);
    const again = JSON.parse(run("--session", session).stdout);
    assert.deepEqual(again.created, []);
    assert.equal(again.updated.length, 2);
    assert.equal(fs.readdirSync(path.join(project, "docs/adr")).length, 2);
  });

  test("reports which ADRs need a why from the thread", () => {
    const { session } = tmpProject([question({ answer: { kind: "option", option: "B" } })]);
    const summary = JSON.parse(run("--session", session).stdout);
    assert.deepEqual(summary.needsWhy, ["docs/adr/0001-where-do-staged-answers-live.md"]);
  });

  test("--dry-run writes nothing, and no durable decisions never create docs/adr", () => {
    const a = tmpProject([question()]);
    const dry = JSON.parse(run("--session", a.session, "--dry-run").stdout);
    assert.equal(dry.created.length, 1);
    assert.equal(fs.existsSync(path.join(a.project, "docs/adr")), false);

    const b = tmpProject([question({ durable: false })]);
    assert.equal(run("--session", b.session).status, 0);
    assert.equal(fs.existsSync(path.join(b.project, "docs/adr")), false);
  });

  test("--project and --adr-dir override where ADRs go", () => {
    const { session } = tmpProject([question()]);
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "export-adrs-other-"));
    const r = run("--session", session, "--project", other, "--adr-dir", "src/billing/docs/adr");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(other, "src/billing/docs/adr/0001-where-do-staged-answers-live.md")));
  });

  test("a missing state.json or --session fails with a one-line error", () => {
    const missing = run("--session", path.join(os.tmpdir(), "no-such-grill-session"));
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /^export-adrs: .*state\.json/);
    assert.equal(missing.stderr.trim().split("\n").length, 1);
    const noArg = run();
    assert.notEqual(noArg.status, 0);
    assert.match(noArg.stderr, /--session/);
  });
});
