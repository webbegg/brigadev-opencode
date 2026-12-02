import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { validateConfig, renderAgent, readModel, MARKER } from "../scripts/profile.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const CLI = path.join(ROOT, "scripts/profile.mjs");

const CONFIG = {
  default: "balanced",
  roles: { plan: ["planner"], implement: ["builder"], light: ["scout"] },
  profiles: {
    balanced: { plan: "p/opus", implement: "p/sonnet", light: "p/haiku" },
    max: { plan: "p/opus", implement: "p/opus", light: "p/opus#high" },
  },
};
const AGENTS = ["planner", "builder", "scout"];
const TEMPLATE = "---\ndescription: Builds things.\nmode: subagent\npermissions:\n  - action: question\n    resource: \"*\"\n    effect: deny\n---\n";

describe("validateConfig", () => {
  test("a complete config is valid", () => {
    assert.deepEqual(validateConfig(CONFIG, AGENTS), []);
  });

  test("a profile missing a role is reported by name", () => {
    const c = structuredClone(CONFIG);
    delete c.profiles.max.light;
    assert.deepEqual(validateConfig(c, AGENTS), ['profile "max" sets no model for role "light"']);
  });

  test("a profile naming an unknown role is reported", () => {
    const c = structuredClone(CONFIG);
    c.profiles.max.review = "p/opus";
    assert.match(validateConfig(c, AGENTS).join(), /profile "max" sets role "review", which is not defined/);
  });

  test("models must look like provider/model with an optional #variant", () => {
    const c = structuredClone(CONFIG);
    c.profiles.balanced.light = "haiku";
    c.profiles.max.plan = "p/opus#";
    const errors = validateConfig(c, AGENTS).join("\n");
    assert.match(errors, /profile "balanced", role "light": "haiku" is not provider\/model/);
    assert.match(errors, /profile "max", role "plan": "p\/opus#" is not provider\/model/);
  });

  test("every agent template must belong to exactly one role", () => {
    assert.match(validateConfig(CONFIG, [...AGENTS, "orphan"]).join(), /agent "orphan" has no role/);
    const c = structuredClone(CONFIG);
    c.roles.light.push("builder");
    assert.match(validateConfig(c, AGENTS).join(), /agent "builder" is in roles implement and light/);
  });

  test("a role naming an agent with no template is reported", () => {
    const c = structuredClone(CONFIG);
    c.roles.light.push("ghost");
    assert.match(validateConfig(c, AGENTS).join(), /role "light" names agent "ghost", which has no template in agents\//);
  });

  test("the default must be a defined profile", () => {
    assert.match(validateConfig({ ...CONFIG, default: "turbo" }, AGENTS).join(), /default profile "turbo" is not defined/);
  });
});

describe("renderAgent", () => {
  test("adds the model and the generated marker to the frontmatter, leaving the rest unchanged", () => {
    const out = renderAgent(TEMPLATE, "p/sonnet", "balanced");
    assert.equal(readModel(out), "p/sonnet");
    assert.ok(out.includes(MARKER));
    assert.ok(out.includes('permissions:\n  - action: question\n    resource: "*"\n    effect: deny\n'));
    assert.ok(out.endsWith("---\n"), "the body stays empty so OpenCode keeps its base prompt");
  });

  test("replaces a model already in the template rather than adding a second", () => {
    const out = renderAgent(TEMPLATE.replace("mode: subagent\n", "mode: subagent\nmodel: x/old\n"), "p/opus", "max");
    assert.equal(out.match(/^model:/gm).length, 1);
    assert.equal(readModel(out), "p/opus");
  });

  test("rendering twice gives the same file, with one marker", () => {
    const once = renderAgent(TEMPLATE, "p/haiku", "balanced");
    assert.equal(renderAgent(once, "p/haiku", "balanced"), once);
  });

  test("a template without frontmatter is an error", () => {
    assert.throws(() => renderAgent("just a prompt\n", "p/opus", "max"), /no frontmatter/);
  });

  test("CRLF templates are handled", () => {
    assert.equal(readModel(renderAgent(TEMPLATE.replace(/\n/g, "\r\n"), "p/opus", "max")), "p/opus");
  });
});

describe("CLI", () => {
  // A throwaway brigadev: profiles.json and agents/ templates, plus an install target.
  function fixture(config = CONFIG) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "profile-"));
    fs.mkdirSync(path.join(root, "agents"));
    for (const a of AGENTS) fs.writeFileSync(path.join(root, "agents", `${a}.md`), TEMPLATE.replace("Builds things.", `The ${a}.`));
    fs.writeFileSync(path.join(root, "profiles.json"), JSON.stringify(config));
    const target = path.join(root, "target");
    const models = path.join(root, "models.txt");
    fs.writeFileSync(models, "p/opus\np/sonnet\np/haiku\n");
    return { root, target, models };
  }
  const run = (f, ...a) => spawnSync(process.execPath, [CLI, ...a, "--root", f.root, "--target", f.target, "--models-file", f.models], { encoding: "utf8" });
  const model = (f, a) => readModel(fs.readFileSync(path.join(f.target, `${a}.md`), "utf8"));

  test("use writes every agent with its role's model and reports the profile", () => {
    const f = fixture();
    const r = run(f, "use", "balanced");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(AGENTS.map((a) => model(f, a)), ["p/opus", "p/sonnet", "p/haiku"]);
    assert.deepEqual(JSON.parse(r.stdout), { profile: "balanced", agents: { planner: "p/opus", builder: "p/sonnet", scout: "p/haiku" } });
  });

  test("use without a name installs the default profile", () => {
    const f = fixture();
    assert.equal(JSON.parse(run(f, "use").stdout).profile, "balanced");
  });

  test("the templates in agents/ are never modified", () => {
    const f = fixture();
    const before = fs.readFileSync(path.join(f.root, "agents/builder.md"), "utf8");
    run(f, "use", "max");
    assert.equal(fs.readFileSync(path.join(f.root, "agents/builder.md"), "utf8"), before);
  });

  test("a symlink to a template in the target is replaced by a generated file, not written through", () => {
    const f = fixture();
    fs.mkdirSync(f.target);
    fs.symlinkSync(path.join(f.root, "agents/builder.md"), path.join(f.target, "builder.md"));
    const before = fs.readFileSync(path.join(f.root, "agents/builder.md"), "utf8");
    assert.equal(run(f, "use", "balanced").status, 0);
    assert.equal(fs.lstatSync(path.join(f.target, "builder.md")).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(path.join(f.root, "agents/builder.md"), "utf8"), before);
    assert.equal(model(f, "builder"), "p/sonnet");
  });

  test("an agent file in the target that brigadev did not write is left alone, and use fails naming it", () => {
    const f = fixture();
    fs.mkdirSync(f.target);
    fs.writeFileSync(path.join(f.target, "scout.md"), "---\ndescription: mine\n---\nMy own agent.\n");
    const r = run(f, "use", "balanced");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /scout\.md was not written by brigadev/);
    assert.equal(fs.readFileSync(path.join(f.target, "scout.md"), "utf8"), "---\ndescription: mine\n---\nMy own agent.\n");
    assert.equal(fs.existsSync(path.join(f.target, "planner.md")), false, "nothing is written when any file is refused");
  });

  test("switching profiles rewrites brigadev's own files", () => {
    const f = fixture();
    run(f, "use", "balanced");
    assert.equal(run(f, "use", "max").status, 0);
    assert.equal(model(f, "scout"), "p/opus#high");
  });

  test("a model this machine does not have is refused before anything is written", () => {
    const f = fixture();
    fs.writeFileSync(f.models, "p/opus\np/sonnet\n");
    const r = run(f, "use", "balanced");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /p\/haiku \(role light\) is not an available model/);
    assert.equal(fs.existsSync(f.target), false);
  });

  test("the #variant is not part of the availability check", () => {
    const f = fixture();
    assert.equal(run(f, "use", "max").status, 0);
  });

  test("an unknown profile lists the defined ones", () => {
    const r = run(fixture(), "use", "turbo");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no profile "turbo" \(defined: balanced, max\)/);
  });

  test("an invalid profiles.json fails with every problem, before writing", () => {
    const c = structuredClone(CONFIG);
    delete c.profiles.max.plan;
    const f = fixture(c);
    const r = run(f, "use", "balanced");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /profile "max" sets no model for role "plan"/);
    assert.equal(fs.existsSync(f.target), false);
  });

  test("show names the installed profile, or custom after a hand edit", () => {
    const f = fixture();
    assert.match(run(f, "show").stderr, /not installed/);
    run(f, "use", "max");
    assert.equal(JSON.parse(run(f, "show").stdout).profile, "max");
    const file = path.join(f.target, "builder.md");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("model: p/opus", "model: p/sonnet"));
    const shown = JSON.parse(run(f, "show").stdout);
    assert.equal(shown.profile, "custom");
    assert.equal(shown.agents.builder, "p/sonnet");
  });

  test("list prints each profile's models per role", () => {
    const out = JSON.parse(run(fixture(), "list").stdout);
    assert.deepEqual(out.profiles.max, CONFIG.profiles.max);
    assert.equal(out.default, "balanced");
  });
});

test("brigadev's own profiles.json is valid against its agents/ templates", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "profiles.json"), "utf8"));
  const agents = fs.readdirSync(path.join(ROOT, "agents")).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  assert.deepEqual(validateConfig(config, agents), []);
  assert.deepEqual(Object.keys(config.roles).sort(), ["implement", "light", "plan", "review"]);
  assert.ok(config.profiles.balanced, "the balanced profile from the plan exists");
});
