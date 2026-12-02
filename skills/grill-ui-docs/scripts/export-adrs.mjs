#!/usr/bin/env node
// Turn a finished grill's durable, answered questions into ADR drafts in domain-modeling's
// format (docs/adr/NNNN-slug.md). Each ADR carries a marker naming its grill session and
// question, so running it again updates the same file instead of adding a duplicate.
//
//   node export-adrs.mjs --session <grill session folder> [--project <root>] [--adr-dir docs/adr] [--dry-run]
//
// Prints one JSON line: { created, updated, skipped, needsWhy } with paths relative to the
// project. needsWhy lists ADRs where the user chose against the recommendation: their reason
// is in the question thread, so the agent fills in the placeholder by hand.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NUMBERED = /^(\d{4})-.*\.md$/;

export function slugify(title) {
  const words = String(title ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let slug = "";
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w;
    if (next.length > 50) break;
    slug = next;
  }
  return slug || (words[0] ? words[0].slice(0, 50) : "decision");
}

const marker = (sessionId, qid) => `<!-- grill-with-ui: session ${sessionId}, question ${qid} -->`;
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const naturalId = (id) => Number(String(id).replace(/\D/g, "")) || 0;
const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

// What the user picked: letters (possibly none, for free text) and the decision sentence.
function resolveDecision(q) {
  const a = q.answer;
  const rec = q.rec ?? {};
  const recLetters = rec.options ?? (rec.option ? [rec.option] : []);
  let letters;
  let text = null;
  if (a.kind === "accept") {
    letters = recLetters;
    if (!letters.length) text = rec.text;
  } else if (a.kind === "option") {
    letters = a.options ?? (a.option ? [a.option] : []);
  } else if (a.kind === "text") {
    letters = [];
    text = a.text;
  } else {
    return { error: `unknown answer kind ${a.kind}` };
  }
  const byKey = new Map((q.options ?? []).map((o) => [o.k, o]));
  const unknown = letters.filter((k) => !byKey.has(k));
  if (unknown.length) return { error: `answer names unknown option ${unknown.join(", ")}` };
  if (!letters.length && !oneLine(text)) return { error: "answer has no decision text" };
  const decision = letters.length ? letters.map((k) => oneLine(byKey.get(k).text)).join("; ") : oneLine(text);
  const followsRec = a.kind === "accept" || (letters.length > 0 && sameSet(letters, recLetters));
  return { letters, decision, followsRec, recLetters, byKey };
}

function ratingWords(ratings) {
  return Object.entries(ratings ?? {}).map(([axis, value]) => `${axis} ${value}`).join(", ");
}

function render(q, sessionId, d) {
  const lines = [`# ${oneLine(q.title)}`, "", marker(sessionId, q.id), ""];
  let why;
  if (d.followsRec) {
    why = oneLine(q.rec?.why);
  } else {
    const rec = d.recLetters.length
      ? `recommended ${d.recLetters.map((k) => `${k} (${oneLine(d.byKey.get(k)?.text)})`).join(", ")}`
      : `recommended "${oneLine(q.rec?.text)}"`;
    why = `<!-- why: the user chose against the recommendation; fill in their reason from the question thread. The grill ${rec}: ${oneLine(q.rec?.why)} -->`;
  }
  lines.push([oneLine(q.body), `We decided: **${d.decision}**.`, why].filter(Boolean).join(" "));
  const options = q.options ?? [];
  if (options.length > 1) {
    lines.push("", "## Considered Options", "");
    for (const o of options) {
      const chosen = d.letters.includes(o.k);
      const words = ratingWords(o.ratings);
      const note = [chosen ? "chosen" : "", words].filter(Boolean).join("; ");
      const label = chosen ? `**${o.k}: ${oneLine(o.text)}**` : `${o.k}: ${oneLine(o.text)}`;
      lines.push(`- ${label}${note ? ` (${note})` : ""}`);
    }
  }
  return lines.join("\n") + "\n";
}

// Pure planning step: which files to write, given the grill state and the ADRs already there.
export function planAdrs({ state, sessionId, existing = [] }) {
  const skipped = [];
  const eligible = [];
  for (const q of state.questions ?? []) {
    if (q.durable !== true) continue;
    if (q.status !== "answered") { skipped.push({ q: q.id, reason: q.status ?? "no status" }); continue; }
    if (!q.answer) { skipped.push({ q: q.id, reason: "answered but no answer recorded" }); continue; }
    eligible.push(q);
  }
  eligible.sort((a, b) => (a.round ?? 0) - (b.round ?? 0) || naturalId(a.id) - naturalId(b.id));

  let next = 1 + Math.max(0, ...existing.map((f) => NUMBERED.exec(f.name)).filter(Boolean).map((m) => Number(m[1])));
  const files = [];
  for (const q of eligible) {
    const d = resolveDecision(q);
    if (d.error) { skipped.push({ q: q.id, reason: d.error }); continue; }
    const content = render(q, sessionId, d);
    const prior = existing.find((f) => f.content.includes(marker(sessionId, q.id)));
    const name = prior ? prior.name : `${String(next++).padStart(4, "0")}-${slugify(q.title)}.md`;
    files.push({ q: q.id, name, content, action: prior ? "update" : "create", needsWhy: !d.followsRec });
  }
  return { files, skipped };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const val = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    o[key] = val;
  }
  return o;
}

function die(msg) {
  process.stderr.write(`export-adrs: ${msg}\n`);
  process.exit(2);
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!o.session || o.session === true) die("--session <grill session folder> is required");
  const statePath = path.join(o.session, "state.json");
  let state;
  try { state = JSON.parse(fs.readFileSync(statePath, "utf8")); } catch (e) { die(`cannot read ${statePath}: ${e.code ?? e.message}`); }
  const project = o.project && o.project !== true ? o.project : state.project;
  if (!project) die("no --project given and state.json has no project");
  const adrRel = o["adr-dir"] && o["adr-dir"] !== true ? o["adr-dir"] : "docs/adr";
  const adrDir = path.resolve(project, adrRel);
  const existing = fs.existsSync(adrDir)
    ? fs.readdirSync(adrDir).filter((n) => n.endsWith(".md")).map((name) => ({ name, content: fs.readFileSync(path.join(adrDir, name), "utf8") }))
    : [];
  const { files, skipped } = planAdrs({ state, sessionId: path.basename(path.resolve(o.session)), existing });
  const rel = (name) => path.posix.join(adrRel.split(path.sep).join("/"), name);
  if (!o["dry-run"] && files.length) {
    fs.mkdirSync(adrDir, { recursive: true });
    for (const f of files) fs.writeFileSync(path.join(adrDir, f.name), f.content);
  }
  process.stdout.write(JSON.stringify({
    created: files.filter((f) => f.action === "create").map((f) => rel(f.name)),
    updated: files.filter((f) => f.action === "update").map((f) => rel(f.name)),
    skipped,
    needsWhy: files.filter((f) => f.needsWhy).map((f) => rel(f.name)),
  }) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
