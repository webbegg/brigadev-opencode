import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { validateConfig } from "../plugin/load.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

const CONFIG = {
  default: "balanced",
  roles: { plan: ["planner"], implement: ["builder"], light: ["scout"] },
  profiles: {
    balanced: { plan: "p/opus", implement: "p/sonnet", light: "p/haiku" },
    max: { plan: "p/opus", implement: "p/opus", light: "p/opus#high" },
  },
};
const AGENTS = ["planner", "builder", "scout"];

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

test("brigadev's own profiles.json is valid against its agents/ templates", () => {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, "profiles.json"), "utf8"));
  const agents = fs.readdirSync(path.join(ROOT, "agents")).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  assert.deepEqual(validateConfig(config, agents), []);
  assert.deepEqual(Object.keys(config.roles).sort(), ["implement", "light", "plan", "review"]);
  assert.ok(config.profiles.balanced, "the balanced profile from the plan exists");
});

test("profile.mjs list prints the profiles; anything else is a usage error", () => {
  const cli = path.join(ROOT, "scripts/profile.mjs");
  const ok = spawnSync(process.execPath, [cli, "list"], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.default, "balanced");
  assert.deepEqual(Object.keys(out.profiles).sort(), ["balanced", "cheap", "max"]);
  const bad = spawnSync(process.execPath, [cli, "use", "max"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /plugin options/);
});
