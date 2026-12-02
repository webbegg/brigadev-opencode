// Static checks on brigadev's own skills: well-formed frontmatter, and every skill, script and
// grill-with-ui command they name still exists. These catch upstream renames after
// `npx skills update` or a grill-with-ui bump before a grill fails halfway through.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseBuildPlan } from "../skills/grill-ui-docs/scripts/check-build-plan.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OWN = path.join(ROOT, "skills");
const MATT = path.join(ROOT, ".agents/skills");
const GRILL_SERVER = path.join(ROOT, "vendor/grill-with-ui/server.mjs");

// brigadev's own skills: real folders under skills/, not the symlinked vendor skill.
const ownSkills = fs.readdirSync(OWN, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !fs.lstatSync(path.join(OWN, d.name)).isSymbolicLink())
  .map((d) => d.name);

function frontmatter(file) {
  const text = fs.readFileSync(file, "utf8");
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { fields: null, body: text };
  const fields = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  return { fields, body: text.slice(m[0].length) };
}

const installed = new Set([
  ...fs.readdirSync(MATT).filter((n) => fs.existsSync(path.join(MATT, n, "SKILL.md"))),
  ...fs.readdirSync(OWN).filter((n) => fs.existsSync(path.join(OWN, n, "SKILL.md"))),
]);

test("brigadev has at least one skill of its own", () => {
  assert.ok(ownSkills.length > 0);
});

test("the grill-with-ui symlink resolves to the pinned submodule's skill", () => {
  const link = path.join(OWN, "grill-with-ui");
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(ROOT, "vendor/grill-with-ui")));
  assert.equal(frontmatter(path.join(link, "SKILL.md")).fields.name, "grill-with-ui");
});

test("BUILD-PLAN.md's example plan passes check-build-plan, so the documented format matches the parser", () => {
  const doc = fs.readFileSync(path.join(OWN, "grill-ui-docs/BUILD-PLAN.md"), "utf8");
  const example = /```markdown\n([\s\S]*?)\n```/.exec(doc);
  assert.ok(example, "BUILD-PLAN.md has no ```markdown example");
  const r = parseBuildPlan(example[1]);
  assert.deepEqual(r.errors, []);
  assert.ok(r.tickets.length > 1 && r.tickets.some((t) => t.blockedBy.length > 1), "the example should show multiple blockers");
});

for (const name of ownSkills) {
  describe(`skill ${name}`, () => {
    const dir = path.join(OWN, name);
    const file = path.join(dir, "SKILL.md");
    const { fields, body } = fs.existsSync(file) ? frontmatter(file) : { fields: null, body: "" };

    test("has a SKILL.md with frontmatter", () => {
      assert.ok(fs.existsSync(file), "missing SKILL.md");
      assert.ok(fields, "missing --- frontmatter ---");
    });

    test("its name matches its folder, which is OpenCode's skill ID", () => {
      assert.equal(fields?.name, name);
      assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    });

    test("has a description, and disable-model-invocation is a boolean when set", () => {
      assert.ok(fields?.description, "missing description");
      if ("disable-model-invocation" in (fields ?? {})) assert.match(fields["disable-model-invocation"], /^(true|false)$/);
    });

    test("every skill it tells the agent to load is installed", () => {
      const named = [];
      for (const m of body.matchAll(/[Cc]all the skill tool[^.\n]*/g)) {
        for (const q of m[0].matchAll(/"([a-z0-9-]+)"/g)) named.push(q[1]);
      }
      for (const id of named) assert.ok(installed.has(id), `names skill "${id}", which is not installed`);
    });

    test("every $SKILL/ path it names exists", () => {
      for (const m of body.matchAll(/\$SKILL\/([\w./-]+)/g)) {
        assert.ok(fs.existsSync(path.join(dir, m[1])), `$SKILL/${m[1]} does not exist`);
      }
    });

    test("every grill-with-ui subcommand and flag it uses still exists upstream", () => {
      const server = fs.readFileSync(GRILL_SERVER, "utf8");
      // server.mjs dispatches through `const cmds = { new: cmdNew, ... }` and reads flags as `o.<name>`.
      const cmdMap = /const cmds = \{([^}]*)\}/.exec(server);
      assert.ok(cmdMap, "grill-with-ui's command table moved; update this test");
      const commands = new Set([...cmdMap[1].matchAll(/(\w+):/g)].map((m) => m[1]));
      const uses = [...body.matchAll(/\$GRILL\/server\.mjs (\w+)([^`\n]*)/g)];
      assert.ok(uses.length > 0, "the skill names no grill-with-ui commands; is the pattern stale?");
      for (const [, sub, rest] of uses) {
        assert.ok(commands.has(sub), `grill-with-ui has no "${sub}" command`);
        for (const f of rest.matchAll(/--([a-z-]+)/g)) {
          const prop = f[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          assert.ok(new RegExp(`\\bo\\.${prop}\\b|o\\["${f[1]}"\\]`).test(server), `grill-with-ui reads no --${f[1]} flag (used with ${sub})`);
        }
      }
    });

    const markdown = fs.readdirSync(dir).filter((n) => n.endsWith(".md"));

    test("its prose has no em-dashes", () => {
      for (const n of markdown) assert.doesNotMatch(fs.readFileSync(path.join(dir, n), "utf8"), /—/, n);
    });

    test("every relative link in its markdown resolves", () => {
      for (const n of markdown) {
        const text = fs.readFileSync(path.join(dir, n), "utf8");
        for (const m of text.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
          if (/^[a-z]+:/i.test(m[1])) continue;
          assert.ok(fs.existsSync(path.join(dir, m[1])), `${n} links to ${m[1]}, which does not exist`);
        }
      }
    });
  });
}
