// The grill-with-ui behaviour grill-ui-docs's OpenCode listener relies on: a background
// `wait --after <handled>` returns the next send exactly once, a re-armed wait never replays a
// handled send, and a send that lands while no waiter runs is not lost. The OpenCode side (the
// background completion waking the session) needs a model; see scripts/spikes/probe-listener.sh.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const SERVER = path.resolve(import.meta.dirname, "../vendor/grill-with-ui/server.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "brigadev-listener-"));
const env = { ...process.env, GRILL_HOME: path.join(root, "grill-home") };
const project = path.join(root, "project");
let session;
let url;
let serverPid;

const grill = (args, input) => {
  const r = spawnSync(process.execPath, [SERVER, ...args], { cwd: project, env, input, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`grill ${args[0]} failed (${r.status}): ${r.stderr}`);
  return r.stdout;
};

// Start `wait` the way the skill does (a separate background process) and resolve on exit.
function startWait(afterSeq, timeoutSeconds) {
  const child = spawn(process.execPath, [SERVER, "wait", "--session", session, "--after", String(afterSeq), "--timeout", String(timeoutSeconds)], { cwd: project, env });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  return new Promise((resolve) => child.on("exit", (code) => resolve({ code, out: out.trim() })));
}

async function send(text) {
  const res = await fetch(`${url}send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ actions: [{ q: "q1", type: "thread", text }] }),
  });
  assert.equal(res.status, 200);
  return (await res.json()).seq;
}

const parse = (line) => JSON.parse(line);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(() => {
  fs.mkdirSync(project);
  session = JSON.parse(grill(["new", "--topic", "listener contract"])).session;
  grill(["patch", "--session", session], JSON.stringify({
    agent: { status: "waiting" },
    questions: [{ id: "q1", round: 1, title: "Probe", body: "A thread target.", options: [{ k: "A", text: "Yes" }, { k: "B", text: "No" }], rec: { option: "A", why: "Fine." } }],
  }));
  const ready = parse(grill(["serve", "--session", session, "--detach"]).trim().split("\n").pop());
  url = ready.url;
  serverPid = ready.pid;
});

after(() => {
  try { process.kill(serverPid); } catch { /* already gone */ }
  fs.rmSync(root, { recursive: true, force: true });
});

test("a waiting listener exits 0 with the send line as soon as the page sends", async () => {
  const waiting = startWait(0, 30);
  await sleep(500);
  const seq = await send("first");
  const { code, out } = await waiting;
  assert.equal(code, 0);
  const ev = parse(out);
  assert.equal(ev.type, "send");
  assert.equal(ev.seq, seq);
  assert.deepEqual(ev.actions, [{ q: "q1", type: "thread", text: "first" }]);
  assert.equal(out.split("\n").length, 1, "exactly one send line per wait");
});

test("waiting writes the heartbeat the page uses to show an agent is listening", async () => {
  const waiting = startWait(1, 1);
  await sleep(400);
  const beat = JSON.parse(fs.readFileSync(path.join(session, "listener.json"), "utf8"));
  assert.equal(beat.via, "wait");
  await waiting;
});

test("a re-armed listener with the handled seq does not replay it, and idles out with exit 3", async () => {
  const { code, out } = await startWait(1, 1);
  assert.equal(code, 3);
  assert.equal(out, "");
});

test("a send that lands while no listener runs is returned by the next re-arm, not lost", async () => {
  const seq = await send("while handling");
  const { code, out } = await startWait(1, 5);
  assert.equal(code, 0);
  assert.equal(parse(out).seq, seq);
});

test("two sends queued while handling: pending lists exactly those past handled, and re-arms return them in order", async () => {
  grill(["patch", "--session", session], JSON.stringify({ agent: { handled: 2 } }));
  const a = await send("queued one");
  const b = await send("queued two");
  const pending = grill(["pending", "--session", session]).trim().split("\n").map(parse);
  assert.deepEqual(pending.map((e) => e.seq), [a, b]);
  const first = await startWait(a - 1, 5);
  assert.equal(parse(first.out).seq, a);
  const second = await startWait(a, 5);
  assert.equal(parse(second.out).seq, b);
});
