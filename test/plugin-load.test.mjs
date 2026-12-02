import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadBrigadev, parseFrontmatter, parseModel, expandCommand } from "../plugin/load.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("parseFrontmatter", () => {
  test("reads plain, double-quoted (with escapes) and single-quoted values, and the body", () => {
    const { fields, body } = parseFrontmatter('---\nname: a\ndescription: "Say \\"hi\\": now"\nhint: \'x: y\'\n---\nBody line\n');
    assert.deepEqual(fields, { name: "a", description: 'Say "hi": now', hint: "x: y" });
    assert.equal(body, "Body line\n");
  });

  test("skips nested blocks but keeps the top-level keys after them", () => {
    const { fields } = parseFrontmatter("---\nname: pr\nmetadata:\n  credits:\n    skill: show-me\ndescription: Use it.\n---\n");
    assert.deepEqual(fields, { name: "pr", metadata: "", description: "Use it." });
  });

  test("collects permission rules", () => {
    const { permissions } = parseFrontmatter('---\nmode: subagent\npermissions:\n  - action: shell\n    resource: "git push*"\n    effect: deny\n  - action: question\n    resource: "*"\n    effect: deny\n---\n');
    assert.deepEqual(permissions, [
      { action: "shell", resource: "git push*", effect: "deny" },
      { action: "question", resource: "*", effect: "deny" },
    ]);
  });

  test("list items under any other key are not permissions", () => {
    const { permissions } = parseFrontmatter('---\nexamples:\n  - action: shell\n    resource: "rm -rf *"\n    effect: allow\npermissions:\n  - action: edit\n    resource: "*"\n    effect: deny\n---\n');
    assert.deepEqual(permissions, [{ action: "edit", resource: "*", effect: "deny" }]);
  });

  test("no frontmatter gives no fields and the whole text as body; CRLF is handled", () => {
    assert.deepEqual(parseFrontmatter("just text\n"), { fields: {}, permissions: [], body: "just text\n" });
    assert.equal(parseFrontmatter("---\r\nname: x\r\n---\r\nB\r\n").fields.name, "x");
  });
});

describe("parseModel", () => {
  test("splits provider, model and variant", () => {
    assert.deepEqual(parseModel("claude-agent/opus"), { providerID: "claude-agent", id: "opus" });
    assert.deepEqual(parseModel("anthropic/claude-sonnet-5-5#high"), { providerID: "anthropic", id: "claude-sonnet-5-5", variant: "high" });
  });

  test("rejects anything that is not provider/model", () => {
    for (const bad of ["opus", "a/", "/b", "a/b#"]) assert.throws(() => parseModel(bad), /not provider\/model/);
  });
});

describe("expandCommand", () => {
  test("puts the arguments where $ARGUMENTS is, every time it appears", () => {
    assert.equal(expandCommand("Run $ARGUMENTS. Again: $ARGUMENTS", "--from d.md"), "Run --from d.md. Again: --from d.md");
  });

  test("appends the arguments after a blank line when the template has no placeholder, and adds nothing when empty", () => {
    assert.equal(expandCommand("Do it.", "x y"), "Do it.\n\nx y");
    assert.equal(expandCommand("Do it.", "  "), "Do it.");
  });

  test("arguments containing $ are inserted literally", () => {
    assert.equal(expandCommand("A $ARGUMENTS", "$& $1 $$"), "A $& $1 $$");
  });
});

describe("loadBrigadev on this repo", () => {
  const b = loadBrigadev({ root: ROOT });
  const skill = (id) => b.skills.find((s) => s.id === id);

  test("registers brigadev's skills, grill-with-ui and every installed Matt skill, each once", () => {
    const matt = fs.readdirSync(path.join(ROOT, ".agents/skills")).filter((n) => fs.existsSync(path.join(ROOT, ".agents/skills", n, "SKILL.md")));
    for (const id of ["ship", "grill-ui-docs", "ask-brigadev", "grill-with-ui", ...matt]) assert.ok(skill(id), `missing skill ${id}`);
    assert.equal(new Set(b.skills.map((s) => s.id)).size, b.skills.length, "duplicate skill IDs");
    assert.equal(b.skills.length, matt.length + 4);
  });

  test("each skill points at its real SKILL.md, so its scripts resolve from that folder", () => {
    assert.equal(skill("ship").path, path.join(ROOT, "skills/ship/SKILL.md"));
    assert.equal(skill("grill-with-ui").path, path.join(ROOT, "vendor/grill-with-ui/SKILL.md"));
    for (const s of b.skills) assert.ok(path.isAbsolute(s.path) && fs.existsSync(s.path), s.path);
  });

  test("the content is the body without frontmatter, and descriptions are filled", () => {
    assert.match(skill("ship").content, /^\n?# ship/);
    assert.doesNotMatch(skill("ship").content, /^---/);
    for (const s of b.skills) assert.ok(s.description, `${s.id} has no description`);
  });

  test("user-invoked skills are not auto-invoked; model-invoked ones are", () => {
    assert.equal(skill("ship").autoinvoke, false);
    assert.equal(skill("to-spec").autoinvoke, false);
    assert.equal(skill("tdd").autoinvoke, true);
    assert.equal(skill("grill-with-ui").autoinvoke, true);
  });

  test("the default profile gives each role agent its model", () => {
    const models = Object.fromEntries(b.agents.map((a) => [a.id, a.model]));
    assert.equal(b.profile, "balanced");
    assert.deepEqual(models, {
      "brigadev-light": { providerID: "claude-agent", id: "haiku" },
      "brigadev-planner": { providerID: "claude-agent", id: "opus" },
      "ship-implementer": { providerID: "claude-agent", id: "sonnet" },
      "ship-reviewer": { providerID: "claude-agent", id: "opus" },
    });
  });

  test("agents keep their mode, description and every permission rule from agents/", () => {
    const impl = b.agents.find((a) => a.id === "ship-implementer");
    assert.equal(impl.mode, "subagent");
    assert.match(impl.description, /ship ticket/);
    assert.ok(impl.permissions.some((r) => r.action === "shell" && r.resource === "git push*" && r.effect === "deny"));
    assert.equal(impl.permissions.length, 6);
    assert.equal(impl.system, undefined, "an empty body keeps OpenCode's base prompt");
  });

  test("commands carry their agent and template", () => {
    const ship = b.commands.find((c) => c.name === "ship");
    assert.equal(ship.agent, "brigadev-planner");
    assert.match(ship.template, /skill tool with id "ship"/);
    assert.deepEqual(b.commands.map((c) => c.name).sort(), ["grill", "ship"]);
  });
});

describe("loadBrigadev options", () => {
  test("a named profile and per-role overrides, including a variant", () => {
    const b = loadBrigadev({ root: ROOT, options: { profile: "max", models: { light: "claude-agent/haiku#fast" } } });
    const m = Object.fromEntries(b.agents.map((a) => [a.id, a.model]));
    assert.equal(b.profile, "max");
    assert.deepEqual(m["ship-implementer"], { providerID: "claude-agent", id: "opus" });
    assert.deepEqual(m["brigadev-light"], { providerID: "claude-agent", id: "haiku", variant: "fast" });
  });

  test("an unknown profile, role or malformed model is an error naming it", () => {
    assert.throws(() => loadBrigadev({ root: ROOT, options: { profile: "turbo" } }), /no profile "turbo" \(defined: balanced, max, cheap\)/);
    assert.throws(() => loadBrigadev({ root: ROOT, options: { models: { deploy: "a/b" } } }), /unknown role "deploy"/);
    assert.throws(() => loadBrigadev({ root: ROOT, options: { models: { light: "haiku" } } }), /"haiku" is not provider\/model/);
  });
});

describe("loadBrigadev on a minimal tree", () => {
  // The smallest brigadev layout, to test precedence and failure cases.
  function tree({ ownSkill = "dup", mattSkill = "dup", profiles } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-load-"));
    const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    w(`skills/${ownSkill}/SKILL.md`, "---\nname: own\ndescription: Own.\n---\nOWN\n");
    w(`.agents/skills/${mattSkill}/SKILL.md`, "---\nname: matt\ndescription: Matt.\n---\nMATT\n");
    w("vendor/grill-with-ui/SKILL.md", "---\nname: grill-with-ui\ndescription: G.\n---\nG\n");
    w("agents/worker.md", "---\ndescription: W.\nmode: subagent\n---\nYou are the worker.\n");
    w("commands/go.md", "---\ndescription: Go.\n---\nGo $ARGUMENTS\n");
    w("profiles.json", JSON.stringify(profiles ?? { default: "p", roles: { implement: ["worker"] }, profiles: { p: { implement: "x/y" } } }));
    return root;
  }

  test("a brigadev skill wins over a Matt skill with the same ID, and the clash is reported", () => {
    const b = loadBrigadev({ root: tree() });
    const dup = b.skills.filter((s) => s.id === "dup");
    assert.equal(dup.length, 1);
    assert.equal(dup[0].content, "OWN\n");
    assert.match(b.warnings.join(), /skill "dup" from skills\/ replaces the one in \.agents\/skills\//);
  });

  test("an agent body becomes its system prompt, and a command without agent has none", () => {
    const b = loadBrigadev({ root: tree({ ownSkill: "a", mattSkill: "b" }) });
    assert.equal(b.agents[0].system, "You are the worker.\n");
    assert.equal(b.commands[0].agent, undefined);
    assert.deepEqual(b.warnings, []);
  });

  test("an invalid profiles.json fails with its problems", () => {
    const root = tree({ profiles: { default: "p", roles: { implement: ["worker"] }, profiles: { p: {} } } });
    assert.throws(() => loadBrigadev({ root }), /profile "p" sets no model for role "implement"/);
  });
});
