#!/usr/bin/env node
// End-to-end smoke run of grill-ui-docs in a real OpenCode session, with this script playing the
// browser page: it accepts every recommendation in round 1, then accepts the rest and presses
// Finish. It checks the protocol (round published, waiter armed and re-armed, sends handled)
// and the paper trail (design doc, one ADR per durable answer, server and waiter stopped).
//
//   node scripts/smoke/grill-ui-docs.mjs --project <dir> [--model provider/id] [--topic "..."]
//
// Uses the real ~/.grill-with-ui (or $GRILL_HOME). Costs model tokens.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseBuildPlan } from "../../skills/grill-ui-docs/scripts/check-build-plan.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const project = path.resolve(args.project ?? ".");
const [providerID, modelId] = (args.model ?? "claude-agent/sonnet").split("/");
const topic = args.topic ?? "Add due dates to todos";
const buildPlan = "build-plan" in args;
const grillHome = process.env.GRILL_HOME ?? path.join(os.homedir(), ".grill-with-ui");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = (method, route, body) => {
  const r = spawnSync("opencode", ["api", method, route, ...(body ? ["--data", JSON.stringify(body)] : [])], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`opencode api ${method} ${route}: ${r.stderr}`);
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

async function until(what, fn, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

function grillSessions() {
  const base = path.join(grillHome, "sessions");
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).flatMap((key) => fs.readdirSync(path.join(base, key)).map((id) => path.join(base, key, id)))
    .filter((dir) => readJson(path.join(dir, "state.json"))?.project === project);
}

function acceptAll(state) {
  return state.questions
    .filter((q) => q.status === "open" || q.status === "reopened")
    .map((q) => (q.multi ? { q: q.id, type: "answer", kind: "accept", options: q.rec?.options ?? [] } : { q: q.id, type: "answer", kind: "accept" }));
}

async function send(session, actions) {
  const { url } = readJson(path.join(session, "server.json"));
  const res = await fetch(`${url}send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actions }) });
  return (await res.json()).seq;
}

const before = new Set(grillSessions());
const sid = api("post", "/api/session", { title: "brigadev smoke: grill-ui-docs", location: { directory: project }, model: { providerID, id: modelId } }).data.id;
console.log(`opencode session ${sid}, model ${providerID}/${modelId}, project ${project}`);
let session;
try {
  api("post", `/api/session/${sid}/prompt`, {
    text: `${topic}\n\n${buildPlan ? "Build plan: required.\n\n" : ""}This is an automated smoke test of the skill: start serve without --open, and expect every answer to arrive as a page send.`,
    skills: [{ id: "grill-ui-docs" }],
  });

  session = await until("the grill session folder", () => grillSessions().find((d) => !before.has(d)), 5 * 60_000);
  const statePath = path.join(session, "state.json");
  const round1 = await until("round 1 with a waiter armed", () => {
    const s = readJson(statePath);
    const l = readJson(path.join(session, "listener.json"));
    return s?.questions?.length && s.agent?.status === "waiting" && l && alive(l.pid) ? { s, l } : null;
  }, 8 * 60_000);
  check("round 1 published with questions", round1.s.questions.length > 0, `${round1.s.questions.length} questions`);
  check("every question has a recommendation and a level", round1.s.questions.every((q) => q.rec && q.level));
  check("server running", alive(readJson(path.join(session, "server.json")).pid));
  check("a background waiter is armed", alive(round1.l.pid), `pid ${round1.l.pid}`);

  // Send, then wait until the agent has acknowledged it and armed a fresh waiter.
  const handled = (seq, prev, label) => until(label, () => {
    const s = readJson(statePath);
    const l = readJson(path.join(session, "listener.json"));
    return s?.agent?.handled >= seq && s.agent.status === "waiting" && l && l.pid !== prev.pid && alive(l.pid) ? { s, l } : null;
  }, 10 * 60_000);

  const seq1 = await send(session, acceptAll(round1.s));
  const after1 = await handled(seq1, round1.l, "send 1 handled and the waiter re-armed");
  check("send 1 acknowledged in agent.handled", after1.s.agent.handled >= seq1);
  check("round 1 answers recorded", round1.s.questions.every((q) => after1.s.questions.find((x) => x.id === q.id)?.status === "answered"));
  check("the waiter was re-armed with a new process", after1.l.pid !== round1.l.pid, `pid ${after1.l.pid}`);

  let finishActions = [...acceptAll(after1.s), { type: "finish", subagent: true }];
  if (buildPlan) {
    // Walk the whole tree, build plan round included, before pressing Finish.
    let cur = after1;
    let sends = 1;
    while (acceptAll(cur.s).length && sends < 10) {
      const seq = await send(session, acceptAll(cur.s));
      cur = await handled(seq, cur.l, `send ${++sends} handled`);
    }
    check("the tree was walked before Finish", acceptAll(cur.s).length === 0, `${sends} sends, ${cur.s.questions.length} questions`);
    finishActions = [{ type: "finish", subagent: true }];
  }

  const seq2 = await send(session, finishActions);
  const done = await until("Finish", () => {
    const s = readJson(statePath);
    return s?.finished?.doc && s.agent?.handled >= seq2 ? s : null;
  }, 15 * 60_000);
  await sleep(5000);
  const docPath = path.join(project, done.finished.doc);
  check("design doc written", fs.existsSync(docPath), done.finished.doc);

  const durable = done.questions.filter((q) => q.durable && q.status === "answered");
  const adrDir = path.join(project, "docs/adr");
  const adrs = fs.existsSync(adrDir) ? fs.readdirSync(adrDir).map((n) => fs.readFileSync(path.join(adrDir, n), "utf8")) : [];
  const id = path.basename(session);
  const missing = durable.filter((q) => !adrs.some((a) => a.includes(`session ${id}, question ${q.id} -->`)));
  check("one ADR per durable answered question", missing.length === 0, `${durable.length} durable; missing ${missing.map((q) => q.id).join(", ") || "none"}`);
  check("no ADR still has a why placeholder", adrs.every((a) => !a.includes("<!-- why:")));
  const doc = fs.existsSync(docPath) ? fs.readFileSync(docPath, "utf8") : "";
  check("the design doc links the ADRs", durable.length === 0 || /docs\/adr\/\d{4}-|\(\.\.?\/?adr\/\d{4}-|adr\/\d{4}-/.test(doc));
  const terms = done.terms?.length ?? 0;
  check("GLOSSARY.md exists when terms settled", terms === 0 || fs.existsSync(path.join(project, "GLOSSARY.md")), `${terms} terms`);

  if (buildPlan) {
    const r = parseBuildPlan(doc);
    check("the design doc's Build plan passes check-build-plan", r.ok, r.ok ? `${r.seams.length} seams, ${r.tickets.length} tickets` : r.errors.join("; "));
    const cited = /seams in (q\d+), breakdown in (q\d+)/.exec(doc);
    const answered = (qid) => done.questions.find((q) => q.id === qid)?.status === "answered";
    check("the Build plan cites seams and breakdown questions answered on the page", cited && answered(cited[1]) && answered(cited[2]), cited ? `${cited[1]}, ${cited[2]}` : "no citation line");
  }

  await sleep(10_000);
  check("server stopped after Finish", !alive(readJson(path.join(session, "server.json")).pid));
  const lastListener = readJson(path.join(session, "listener.json"));
  check("waiter stopped after Finish", !lastListener || !alive(lastListener.pid));
} catch (e) {
  check("run completed", false, e.message);
} finally {
  console.log(`grill session: ${session ?? "none"}`);
  console.log(`opencode session kept for inspection: ${sid}`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed}/${checks.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}
