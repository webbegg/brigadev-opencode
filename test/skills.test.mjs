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
const AGENTS = path.join(ROOT, "agents");
const COMMANDS = path.join(ROOT, "commands");
const BUILT_IN_AGENTS = new Set(["general", "explore", "build", "plan"]);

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
  "grill-with-ui",
]);

test("brigadev has at least one skill of its own", () => {
  assert.ok(ownSkills.length > 0);
});

test("vendored grill-with-ui is complete and pinned to a commit", () => {
  const dir = path.join(ROOT, "vendor/grill-with-ui");
  for (const f of ["SKILL.md", "server.mjs", "page.html", "visual-brief.md", "README.md", "LICENSE"]) {
    assert.ok(fs.existsSync(path.join(dir, f)), `vendor/grill-with-ui/${f} is missing; re-run scripts/update-grill-with-ui.sh`);
  }
  assert.equal(frontmatter(path.join(dir, "SKILL.md")).fields.name, "grill-with-ui");
  const [repo, commit] = fs.readFileSync(path.join(dir, "VERSION"), "utf8").trim().split("\n");
  assert.match(repo, /grill-with-ui/);
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.ok(!fs.existsSync(path.join(ROOT, ".gitmodules")) || !fs.readFileSync(path.join(ROOT, ".gitmodules"), "utf8").includes("grill-with-ui"), "grill-with-ui must not be a submodule");
});

test("BUILD-PLAN.md's example plan passes check-build-plan, so the documented format matches the parser", () => {
  const doc = fs.readFileSync(path.join(OWN, "grill-ui-docs/BUILD-PLAN.md"), "utf8");
  const example = /```markdown\n([\s\S]*?)\n```/.exec(doc);
  assert.ok(example, "BUILD-PLAN.md has no ```markdown example");
  const r = parseBuildPlan(example[1]);
  assert.deepEqual(r.errors, []);
  assert.ok(r.tickets.length > 1 && r.tickets.some((t) => t.blockedBy.length > 1), "the example should show multiple blockers");
});

describe("agents", () => {
  const files = fs.readdirSync(AGENTS).filter((n) => n.endsWith(".md"));

  for (const n of files) {
    const text = fs.readFileSync(path.join(AGENTS, n), "utf8");
    const { fields, body } = frontmatter(path.join(AGENTS, n));
    // Each permission rule is three lines: action, resource, effect.
    const rules = [...text.matchAll(/- action: (\S+)\n\s+resource: "([^"]*)"\n\s+effect: (\S+)/g)].map((m) => ({ action: m[1], resource: m[2], effect: m[3] }));
    const denies = (action, resource) => rules.some((r) => r.action === action && r.resource === resource && r.effect === "deny");

    test(`${n} is described, has no model of its own, and keeps the base coding prompt`, () => {
      assert.ok(["subagent", "primary"].includes(fields?.mode), `mode ${fields?.mode}`);
      assert.ok(fields?.description);
      assert.ok(!("model" in fields), "models come from profiles.json via scripts/profile.mjs, not the template");
      assert.equal(body.trim(), "", "a non-empty body replaces OpenCode's base prompt");
    });

    test(`${n} cannot push or destroy work, and a subagent cannot ask or delegate`, () => {
      for (const r of ["git push*", "git reset --hard*", "git clean*"]) assert.ok(denies("shell", r), `shell ${r} must be denied`);
      if (fields?.mode === "subagent") {
        assert.ok(denies("question", "*"), "question must be denied: an unattended run cannot wait for answers");
        assert.ok(denies("subagent", "*"));
      }
      assert.ok(!rules.some((r) => r.effect === "allow"), "allow rules here would re-open what the denies close");
    });
  }
});

test("every command loads a skill brigadev provides", () => {
  for (const n of fs.readdirSync(COMMANDS).filter((f) => f.endsWith(".md"))) {
    const { fields, body } = frontmatter(path.join(COMMANDS, n));
    assert.ok(fields?.description, `${n} has no description`);
    const ids = [...body.matchAll(/skill tool with id "([a-z0-9-]+)"/g)].map((m) => m[1]);
    assert.ok(ids.length, `${n} loads no skill`);
    for (const id of ids) assert.ok(installed.has(id), `${n} loads "${id}", which is not installed`);
    assert.match(body, /\$ARGUMENTS/, `${n} drops the user's arguments`);
    assert.equal(fields.agent, "brigadev-planner", `${n} should run as the plan role's agent`);
  }
});

describe("ask-brigadev, the router", () => {
  const file = path.join(OWN, "ask-brigadev/SKILL.md");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const commands = fs.readdirSync(COMMANDS).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  // Names in backticks: `/ship ...` for commands, `@grill-me` for skills.
  const slash = new Set([...text.matchAll(/`\/([a-z0-9-]+)/g)].map((m) => m[1]));
  const at = new Set([...text.matchAll(/`@([a-z0-9-]+)/g)].map((m) => m[1]));

  test("exists", () => assert.ok(text, "skills/ask-brigadev/SKILL.md is missing"));

  test("every /command it names is a brigadev command", () => {
    for (const c of slash) assert.ok(commands.includes(c), `names /${c}, which is not in commands/`);
  });

  test("every @skill it names is installed", () => {
    for (const s of at) assert.ok(installed.has(s), `names @${s}, which is not installed`);
  });

  test("it routes to every brigadev command and skill, so none is invisible", () => {
    for (const c of commands) assert.ok(slash.has(c), `never mentions /${c}`);
    for (const s of ownSkills.filter((n) => n !== "ask-brigadev")) {
      const viaCommand = commands.some((c) => fs.readFileSync(path.join(COMMANDS, `${c}.md`), "utf8").includes(`"${s}"`));
      assert.ok(at.has(s) || viaCommand, `never mentions ${s}, directly or through a command`);
    }
  });

  test("it names every profile in profiles.json", () => {
    const profiles = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "profiles.json"), "utf8")).profiles);
    for (const p of profiles) assert.match(text, new RegExp(`\`${p}\``), `never mentions the ${p} profile`);
  });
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

    test("every subagent it launches is a built-in or defined in agents/", () => {
      const named = new Set([...body.matchAll(/`([a-z0-9-]+)` subagent|fresh\s+`([a-z0-9-]+)`|the `([a-z0-9-]+)` agent/g)].map((m) => m[1] ?? m[2] ?? m[3]));
      for (const a of named) assert.ok(BUILT_IN_AGENTS.has(a) || fs.existsSync(path.join(AGENTS, `${a}.md`)), `launches agent "${a}", which is not defined`);
    });

    test("every $SKILL/ path it names exists", () => {
      for (const m of body.matchAll(/\$SKILL\/([\w./-]+)/g)) {
        assert.ok(fs.existsSync(path.join(dir, m[1])), `$SKILL/${m[1]} does not exist`);
      }
    });

    test("every grill-with-ui subcommand and flag it uses still exists upstream", (t) => {
      if (!body.includes("$GRILL")) return t.skip("does not use grill-with-ui");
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
