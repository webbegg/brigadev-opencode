#!/usr/bin/env node
// Print the model profiles in profiles.json (roles, the default, each profile's model per role)
// after validating them. Choose one in the brigadev plugin's options in opencode.jsonc:
//   { "package": "...", "options": { "profile": "max" } }
//
//   node scripts/profile.mjs list
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateConfig } from "../plugin/load.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function main() {
  const [cmd] = process.argv.slice(2);
  if (cmd !== "list") throw new Error("usage: profile.mjs list (choose a profile in the plugin options; see README)");
  const config = JSON.parse(fs.readFileSync(path.join(root, "profiles.json"), "utf8"));
  const agents = fs.readdirSync(path.join(root, "agents")).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  const errors = validateConfig(config, agents);
  if (errors.length) throw new Error(`profiles.json is invalid:\n  ${errors.join("\n  ")}`);
  process.stdout.write(JSON.stringify({ default: config.default, roles: config.roles, profiles: config.profiles }) + "\n");
}

try { main(); } catch (e) {
  process.stderr.write(`profile: ${e.message}\n`);
  process.exit(1);
}
