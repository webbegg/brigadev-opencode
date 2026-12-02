#!/usr/bin/env node
// End-to-end smoke run of /ship --from <design doc> in a real OpenCode session: no grill, so it
// runs unattended from spec to brief. Checks the run's outcome on git and on disk.
//
//   node scripts/smoke/ship.mjs --project <git repo> --doc <design doc> [--model provider/id] [--test "npm test"]
//
// The project must be a clean git repo whose test command passes. Costs model tokens.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const project = path.resolve(args.project ?? ".");
const doc = args.doc;
const [providerID, modelId] = (args.model ?? "claude-agent/sonnet").split("/");
const testCmd = args.test ?? "npm test";
if (!doc) throw new Error("--doc is required");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd, cwd = project) => spawnSync("sh", ["-c", cmd], { cwd, encoding: "utf8" });
const git = (a) => sh(`git ${a}`).stdout.trim();
const api = (method, route, body) => {
  const r = spawnSync("opencode", ["api", method, route, ...(body ? ["--data", JSON.stringify(body)] : [])], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`opencode api ${method} ${route}: ${r.stderr}`);
  return r.stdout ? JSON.parse(r.stdout) : null;
};
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const testCount = (cwd) => Number(/ℹ tests (\d+)/.exec(sh(`${testCmd} 2>&1`, cwd).stdout)?.[1] ?? 0);

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

if (git("status --porcelain")) throw new Error("the project's working tree is not clean");
const base = git("rev-parse --abbrev-ref HEAD");
const baseSha = git("rev-parse HEAD");
const baseTests = testCount(project);
const runsBefore = new Set(fs.existsSync(path.join(project, ".scratch")) ? fs.readdirSync(path.join(project, ".scratch")) : []);
const started = Date.now();

const sid = api("post", "/api/session", { title: "brigadev smoke: ship", location: { directory: project }, model: { providerID, id: modelId } }).data.id;
console.log(`opencode session ${sid}, model ${providerID}/${modelId}, base ${base} @ ${baseSha.slice(0, 7)} with ${baseTests} tests`);
api("post", `/api/session/${sid}/command`, { name: "ship", text: `--from ${doc}` });

// The run's ship.json lives on the integration branch, which is checked out in the project.
let shipFile = null;
let state = null;
let lastPhase = "";
const deadline = Date.now() + 90 * 60_000;
while (Date.now() < deadline) {
  await sleep(10_000);
  if (!shipFile) {
    const dir = path.join(project, ".scratch");
    const slug = fs.existsSync(dir) && fs.readdirSync(dir).find((d) => !runsBefore.has(d) && fs.existsSync(path.join(dir, d, "ship.json")));
    if (slug) shipFile = path.join(dir, slug, "ship.json");
    continue;
  }
  state = readJson(shipFile) ?? state;
  const summary = state ? `${state.phase} ${state.tickets.map((t) => `${t.n}:${t.status}`).join(" ")}` : "";
  if (summary !== lastPhase) { console.log(`  ${Math.round((Date.now() - started) / 60000)}m  ${summary}`); lastPhase = summary; }
  if (state?.phase === "done") break;
}

try {
  check("the run reached done", state?.phase === "done", state ? `phase ${state.phase}` : "no ship.json found");
  const slug = state?.slug;
  const branch = state?.branch ?? `ship/${slug}`;
  check("the integration branch exists", git(`rev-parse --verify --quiet ${branch}`) !== "", branch);
  check("the base branch is untouched", git(`rev-parse ${base}`) === baseSha, base);
  const files = git(`ls-tree -r --name-only ${branch} .scratch/${slug}`).split("\n");
  check("the spec is committed", files.includes(`.scratch/${slug}/spec.md`));
  const issues = files.filter((f) => /\/issues\/\d{2}-.+\.md$/.test(f));
  check("one issue file per ticket", state && issues.length === state.tickets.length, `${issues.length} issue files, ${state?.tickets.length} tickets`);
  check("every ticket is done", state?.tickets.every((t) => t.status === "done"), state?.tickets.map((t) => `${t.n}:${t.status}`).join(" "));
  const merges = git(`log --merges --format=%s ${base}..${branch}`).split("\n").filter((s) => /Merge ticket \d+/.test(s));
  check("each done ticket has its own merge commit", state && merges.length >= state.tickets.filter((t) => t.status === "done").length, `${merges.length} ticket merges`);
  check("the brief and PR body are committed", files.includes(`.scratch/${slug}/brief.md`) && files.includes(`.scratch/${slug}/pr.md`));

  const verify = fs.mkdtempSync(path.join(os.tmpdir(), "ship-verify-"));
  sh(`git worktree add --detach ${verify} ${branch}`);
  const result = sh(`${testCmd} 2>&1`, verify);
  const branchTests = testCount(verify);
  check("the tests pass on the integration branch", result.status === 0, `${branchTests} tests`);
  check("the build added tests", branchTests > baseTests, `${baseTests} → ${branchTests}`);
  sh(`git worktree remove --force ${verify}`);

  const worktrees = git("worktree list --porcelain").split("\n").filter((l) => l.startsWith("worktree ")).length;
  check("the ticket worktrees were removed", worktrees === 1, `${worktrees} worktrees`);
  check("nothing was pushed (no remote configured)", git("remote") === "");
} finally {
  console.log(`opencode session kept for inspection: ${sid}`);
  console.log(`took ${Math.round((Date.now() - started) / 60000)} minutes`);
  const failed = checks.filter((c) => !c.ok).length;
  console.log(`${checks.length - failed}/${checks.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}
