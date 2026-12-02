#!/usr/bin/env node
// The state of one ship run, kept in <project>/.scratch/<slug>/ship.json so a run can resume
// after a crash or compaction. Every change goes through a rule here: phases move one step at
// a time, the grill only ends with a valid Build plan, tickets start only when their blockers
// are done, and a ticket that fails maxAttempts times goes to a human.
//
//   node ship-state.mjs init           --slug S --topic T [--doc D] [--base B] [--branch BR]   (with --doc: start at spec)
//   node ship-state.mjs advance        --slug S --to PHASE [--doc D] [--base B] [--branch BR]
//   node ship-state.mjs import-tickets --slug S
//   node ship-state.mjs ticket         --slug S --n N --status in-progress|done|failed [--note TEXT]
//   node ship-state.mjs show           --slug S
//   node ship-state.mjs list
//   (all take --project DIR, default the working directory)
//
// Each prints one JSON line: the state plus its computed frontier. A refused change exits 1
// with one line on stderr and leaves ship.json untouched.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseBuildPlan } from "../../grill-ui-docs/scripts/check-build-plan.mjs";

export const PHASES = ["grill", "spec", "tickets", "build", "review", "brief", "done"];
const STATUSES = ["in-progress", "done", "failed"];
const now = () => new Date().toISOString();

function validPlan(planText) {
  const r = parseBuildPlan(planText ?? "");
  if (!r.ok) throw new Error(`the design doc has no valid Build plan: ${r.errors.slice(0, 3).join("; ")}`);
  return r;
}

export function createState({ slug, topic, doc, phase = "grill", planText, base, branch }) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug ?? "")) throw new Error(`slug must be lowercase kebab-case, got "${slug}"`);
  if (!["grill", "spec"].includes(phase)) throw new Error(`a run can only start at grill or spec, not ${phase}`);
  if (phase === "spec") {
    if (!doc) throw new Error("starting at spec needs the design doc");
    validPlan(planText);
  }
  return { slug, topic, phase, doc: doc ?? null, base: base ?? null, branch: branch ?? null, maxAttempts: 2, tickets: [], history: [{ phase, at: now() }] };
}

export function frontier(s) {
  const byN = new Map(s.tickets.map((t) => [t.n, t]));
  const stuckMemo = new Map();
  // A todo ticket is stuck when some blocker, directly or further back, went to a human.
  const stuck = (t) => {
    if (stuckMemo.has(t.n)) return stuckMemo.get(t.n);
    const v = t.blockedBy.some((b) => byN.get(b).status === "ready-for-human" || (byN.get(b).status === "todo" && stuck(byN.get(b))));
    stuckMemo.set(t.n, v);
    return v;
  };
  const pick = (pred) => s.tickets.filter(pred).map((t) => t.n);
  const ready = pick((t) => t.status === "todo" && t.blockedBy.every((b) => byN.get(b).status === "done"));
  const inProgress = pick((t) => t.status === "in-progress");
  return {
    ready,
    inProgress,
    done: pick((t) => t.status === "done"),
    forHuman: pick((t) => t.status === "ready-for-human"),
    stuck: pick((t) => t.status === "todo" && stuck(t)),
    complete: s.tickets.length > 0 && ready.length === 0 && inProgress.length === 0,
  };
}

export function advance(s, to, { doc, planText, base, branch } = {}) {
  if (to === s.phase) return s;
  const next = PHASES[PHASES.indexOf(s.phase) + 1];
  if (!PHASES.includes(to) || to !== next) throw new Error(`cannot go from ${s.phase} to ${to}: next is ${next ?? "nothing (done)"}`);
  const out = { ...s, phase: to, history: [...s.history, { phase: to, at: now() }] };
  if (s.phase === "grill") {
    out.doc = doc ?? s.doc;
    if (!out.doc) throw new Error("leaving the grill needs the design doc (--doc)");
    validPlan(planText);
  }
  if (to === "build") {
    if (!s.tickets.length) throw new Error("cannot start the build: no tickets imported");
    out.base = base ?? s.base;
    out.branch = branch ?? s.branch;
    if (!out.base || !out.branch) throw new Error("starting the build needs the base and the integration branch (--base, --branch)");
  }
  if (s.phase === "build") {
    const f = frontier(s);
    if (!f.complete) {
      const left = s.tickets.filter((t) => (t.status === "todo" && !f.stuck.includes(t.n)) || t.status === "in-progress").map((t) => t.n);
      throw new Error(`cannot leave the build: tickets still to build: ${left.join(", ")}`);
    }
  }
  return out;
}

export function importTickets(s, { planText, issueFiles }) {
  if (s.phase !== "tickets") throw new Error(`tickets are imported in the tickets phase, not ${s.phase}`);
  if (s.tickets.length) throw new Error("tickets are already imported");
  const plan = validPlan(planText);
  const fileFor = new Map();
  for (const name of issueFiles) {
    const m = /^(\d{2,})-.+\.md$/.exec(name);
    if (!m) continue;
    const n = Number(m[1]);
    if (fileFor.has(n)) throw new Error(`two issue files for ticket ${n}: ${fileFor.get(n)} and ${name}`);
    fileFor.set(n, name);
  }
  const missing = plan.tickets.filter((t) => !fileFor.has(t.n)).map((t) => t.n);
  if (missing.length) throw new Error(`no issue file for tickets ${missing.join(", ")}`);
  return {
    ...s,
    tickets: plan.tickets.map((t) => ({ n: t.n, title: t.title, blockedBy: t.blockedBy, file: fileFor.get(t.n), status: "todo", attempts: 0, notes: [] })),
  };
}

export function setTicket(s, n, status, note) {
  if (s.phase !== "build") throw new Error(`tickets move only in the build phase, not ${s.phase}`);
  if (!STATUSES.includes(status)) throw new Error(`unknown status ${status} (use ${STATUSES.join(", ")})`);
  const t = s.tickets.find((x) => x.n === n);
  if (!t) throw new Error(`no ticket ${n}`);
  const updated = { ...t, notes: note ? [...t.notes, note] : t.notes };
  if (status === "in-progress") {
    if (t.status !== "in-progress") {
      const f = frontier(s);
      if (!f.ready.includes(n)) {
        const blockers = t.blockedBy.filter((b) => s.tickets.find((x) => x.n === b).status !== "done");
        throw new Error(`ticket ${n} is not ready: ${t.status !== "todo" ? `it is ${t.status}` : `blocked by ${blockers.join(", ")}`}`);
      }
    }
    updated.status = "in-progress";
  } else {
    if (t.status !== "in-progress") throw new Error(`ticket ${n} is ${t.status}, not in-progress`);
    if (status === "done") updated.status = "done";
    else {
      updated.attempts = t.attempts + 1;
      updated.status = updated.attempts >= s.maxAttempts ? "ready-for-human" : "todo";
    }
  }
  return { ...s, tickets: s.tickets.map((x) => (x.n === n ? updated : x)) };
}

// ---- CLI ----

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) o[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    else o._.push(argv[i]);
  }
  return o;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const [cmd] = o._;
  const project = path.resolve(o.project && o.project !== true ? o.project : ".");
  const scratch = path.join(project, ".scratch");
  const file = (slug) => path.join(scratch, slug, "ship.json");
  const readDoc = (rel) => {
    try { return fs.readFileSync(path.resolve(project, rel), "utf8"); } catch (e) { throw new Error(`cannot read the design doc ${rel}: ${e.code ?? e.message}`); }
  };
  const load = (slug) => {
    let text;
    try { text = fs.readFileSync(file(slug), "utf8"); } catch { throw new Error(`no ship run for ${slug} (${path.relative(project, file(slug))})`); }
    try { return JSON.parse(text); } catch { throw new Error(`${path.relative(project, file(slug))}: ship.json is not valid JSON`); }
  };
  const save = (s) => {
    fs.mkdirSync(path.dirname(file(s.slug)), { recursive: true });
    const tmp = `${file(s.slug)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n");
    fs.renameSync(tmp, file(s.slug));
  };
  const print = (s) => process.stdout.write(JSON.stringify({ ...s, frontier: frontier(s) }) + "\n");
  const need = (key) => {
    if (!o[key] || o[key] === true) throw new Error(`--${key} is required`);
    return o[key];
  };

  switch (cmd) {
    case "init": {
      const slug = need("slug");
      if (fs.existsSync(file(slug))) throw new Error(`a ship run for ${slug} already exists; use show or resume it`);
      const doc = o.doc && o.doc !== true ? o.doc : undefined;
      const opt = (k) => (o[k] && o[k] !== true ? o[k] : undefined);
      const s = createState({ slug, topic: need("topic"), doc, phase: doc ? "spec" : "grill", planText: doc ? readDoc(doc) : undefined, base: opt("base"), branch: opt("branch") });
      save(s);
      return print(s);
    }
    case "advance": {
      const s = load(need("slug"));
      const doc = o.doc && o.doc !== true ? o.doc : s.doc;
      const next = advance(s, need("to"), {
        doc,
        planText: s.phase === "grill" && doc ? readDoc(doc) : undefined,
        base: o.base && o.base !== true ? o.base : undefined,
        branch: o.branch && o.branch !== true ? o.branch : undefined,
      });
      save(next);
      return print(next);
    }
    case "import-tickets": {
      const s = load(need("slug"));
      const dir = path.join(scratch, s.slug, "issues");
      const next = importTickets(s, { planText: readDoc(s.doc), issueFiles: fs.existsSync(dir) ? fs.readdirSync(dir) : [] });
      save(next);
      return print(next);
    }
    case "ticket": {
      const s = load(need("slug"));
      const next = setTicket(s, Number(need("n")), need("status"), o.note && o.note !== true ? o.note : undefined);
      save(next);
      return print(next);
    }
    case "show":
      return print(load(need("slug")));
    case "list": {
      const runs = fs.existsSync(scratch)
        ? fs.readdirSync(scratch).filter((d) => fs.existsSync(file(d))).map((d) => {
            const s = load(d);
            return { slug: s.slug, topic: s.topic, phase: s.phase };
          })
        : [];
      return process.stdout.write(JSON.stringify({ runs }) + "\n");
    }
    default:
      throw new Error("usage: ship-state.mjs init|advance|import-tickets|ticket|show|list --slug S ...");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) {
    process.stderr.write(`ship-state: ${e.message}\n`);
    process.exit(1);
  }
}
