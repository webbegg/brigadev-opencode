#!/usr/bin/env node
// Parse and validate the "## Build plan" section of a grill design doc (format in
// BUILD-PLAN.md next to this skill). The plan is what spec and ticket writing consume, so it
// must be machine-checkable: seams listed, tickets numbered 1..n in blockers-first order,
// every blocker earlier in the list (which also rules out cycles), every ticket with criteria.
//
//   node check-build-plan.mjs <design doc>
//
// Prints one JSON line { ok, errors, seams, tickets } and exits 0 when ok, 1 when not,
// 2 when the file cannot be read.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TICKET = /^(\d+)\. \*\*(.+?)\*\*: (.+?) Blocked by: (none|\d+(?:, *\d+)*)\.$/i;
const SEAM = /^- \*\*(.+?)\*\*: (.+)$/;
const CRITERION = /^\s+- \[[ xX]\] ?(.*)$/;

// [start, end) line indexes of the block that starts at a heading matching `heading` and
// runs until the next heading of the same or a higher level.
function block(lines, heading, level, from = 0, to = lines.length) {
  const start = lines.findIndex((l, i) => i >= from && i < to && l.trim() === heading);
  if (start < 0) return null;
  const stop = new RegExp(`^#{1,${level}} `);
  let end = start + 1;
  while (end < to && !stop.test(lines[end])) end++;
  return [start + 1, end];
}

export function parseBuildPlan(text) {
  const lines = String(text).split(/\r?\n/);
  const errors = [];
  const seams = [];
  const tickets = [];
  const plan = block(lines, "## Build plan", 2);
  if (!plan) return { ok: false, errors: ['no "## Build plan" section'], seams, tickets };

  const seamBlock = block(lines, "### Seams", 3, ...plan);
  if (!seamBlock) errors.push('no "### Seams" subsection in the Build plan');
  else {
    for (let i = seamBlock[0]; i < seamBlock[1]; i++) {
      if (!lines[i].startsWith("- ")) continue;
      const m = SEAM.exec(lines[i].trim());
      if (m) seams.push({ name: m[1].trim(), detail: m[2].trim() });
      else errors.push(`line ${i + 1}: not a well-formed seam (expected "- **name**: what is tested through it")`);
    }
    if (!seams.length) errors.push("Seams lists no seam");
  }

  const ticketBlock = block(lines, "### Tickets", 3, ...plan);
  if (!ticketBlock) errors.push('no "### Tickets" subsection in the Build plan');
  else {
    let current = null;
    for (let i = ticketBlock[0]; i < ticketBlock[1]; i++) {
      const line = lines[i];
      if (/^\d+\./.test(line)) {
        const m = TICKET.exec(line.trim());
        if (!m) {
          errors.push(`line ${i + 1}: not a well-formed ticket (expected "N. **Title**: what it delivers. Blocked by: none." or "Blocked by: 1, 2.")`);
          current = null;
          continue;
        }
        current = {
          n: Number(m[1]),
          title: m[2].trim(),
          delivers: m[3].trim(),
          blockedBy: /^none$/i.test(m[4]) ? [] : m[4].split(",").map((s) => Number(s.trim())),
          criteria: [],
        };
        tickets.push(current);
        continue;
      }
      const c = CRITERION.exec(line);
      if (c && current && c[1].trim()) current.criteria.push(c[1].trim());
    }
    if (!tickets.length && !errors.some((e) => e.includes("well-formed ticket"))) errors.push("Tickets lists no ticket");

    const count = tickets.length;
    tickets.forEach((t, idx) => {
      if (t.n !== idx + 1) errors.push(`ticket ${t.n} should be numbered ${idx + 1} (tickets run 1..n in order)`);
      const seen = new Set();
      for (const b of t.blockedBy) {
        if (seen.has(b)) { errors.push(`ticket ${t.n} lists blocker ${b} twice`); continue; }
        seen.add(b);
        if (b === t.n) errors.push(`ticket ${t.n} is blocked by itself`);
        else if (b > count || b < 1) errors.push(`ticket ${t.n} is blocked by ${b}, which does not exist`);
        else if (b > t.n) errors.push(`ticket ${t.n} is blocked by ${b}, which comes later (list blockers first)`);
      }
      if (!t.criteria.length) errors.push(`ticket ${t.n} has no acceptance criteria`);
    });
  }

  return { ok: errors.length === 0, errors, seams, tickets };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    process.stderr.write("check-build-plan: usage: check-build-plan.mjs <design doc>\n");
    process.exit(2);
  }
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) {
    process.stderr.write(`check-build-plan: cannot read ${file}: ${e.code ?? e.message}\n`);
    process.exit(2);
  }
  const result = parseBuildPlan(text);
  process.stdout.write(JSON.stringify(result) + "\n");
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
