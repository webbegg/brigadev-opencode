// What the brigadev OpenCode plugin registers, computed from the repo's files with no OpenCode
// dependency so it can be tested directly: skills (brigadev's, vendored grill-with-ui, Matt's),
// the role agents with their profile's models, and the commands.
import fs from "node:fs";
import path from "node:path";

const MODEL = /^([\w.-]+)\/([\w.:-]+)(?:#([\w.-]+))?$/;

export function parseFrontmatter(text) {
  const src = String(text).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (!m) return { fields: {}, permissions: [], body: src };
  const fields = {};
  const permissions = [];
  let block = null;
  for (const line of m[1].split("\n")) {
    const top = /^([\w/-]+):\s*(.*)$/.exec(line);
    if (top) {
      fields[top[1]] = unquote(top[2]);
      block = top[1];
      continue;
    }
    if (block !== "permissions") continue;
    const item = /^\s*-\s+(\w+):\s*(.*)$/.exec(line);
    const cont = /^\s+(\w+):\s*(.*)$/.exec(line);
    if (item) permissions.push({ [item[1]]: unquote(item[2]) });
    else if (cont && permissions.length) permissions[permissions.length - 1][cont[1]] = unquote(cont[2]);
  }
  return { fields, permissions, body: src.slice(m[0].length) };
}

function unquote(v) {
  const s = v.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length > 1) return s.slice(1, -1).replace(/\\(.)/g, "$1");
  if (s.startsWith("'") && s.endsWith("'") && s.length > 1) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

export function parseModel(spec) {
  const m = MODEL.exec(spec ?? "");
  if (!m) throw new Error(`"${spec}" is not provider/model[#variant]`);
  return m[3] ? { providerID: m[1], id: m[2], variant: m[3] } : { providerID: m[1], id: m[2] };
}

export function expandCommand(template, args = "") {
  const a = String(args).trim();
  if (template.includes("$ARGUMENTS")) return template.split("$ARGUMENTS").join(a);
  return a ? `${template}\n\n${a}` : template;
}

export function validateConfig(config, agentNames) {
  const errors = [];
  const roles = Object.keys(config.roles ?? {});
  const roleOf = new Map();
  for (const [role, agents] of Object.entries(config.roles ?? {})) {
    for (const a of agents) {
      if (!agentNames.includes(a)) errors.push(`role "${role}" names agent "${a}", which has no template in agents/`);
      if (roleOf.has(a)) errors.push(`agent "${a}" is in roles ${roleOf.get(a)} and ${role}`);
      else roleOf.set(a, role);
    }
  }
  for (const a of agentNames) if (!roleOf.has(a)) errors.push(`agent "${a}" has no role in profiles.json`);
  for (const [name, models] of Object.entries(config.profiles ?? {})) {
    for (const role of roles) if (!(role in models)) errors.push(`profile "${name}" sets no model for role "${role}"`);
    for (const [role, model] of Object.entries(models)) {
      if (!roles.includes(role)) errors.push(`profile "${name}" sets role "${role}", which is not defined`);
      else if (!MODEL.test(model)) errors.push(`profile "${name}", role "${role}": "${model}" is not provider/model[#variant]`);
    }
  }
  if (!config.profiles?.[config.default]) errors.push(`default profile "${config.default}" is not defined`);
  return errors;
}

// Folders holding one skill each, highest precedence first.
const SKILL_SOURCES = [
  { rel: "skills", each: true },
  { rel: "vendor/grill-with-ui", each: false },
  { rel: ".agents/skills", each: true },
];

function readSkills(root, warnings) {
  const byId = new Map();
  for (const src of SKILL_SOURCES) {
    const dir = path.join(root, src.rel);
    if (!fs.existsSync(dir)) continue;
    const folders = src.each ? fs.readdirSync(dir).sort().map((n) => path.join(dir, n)) : [dir];
    for (const folder of folders) {
      const file = path.join(folder, "SKILL.md");
      if (!fs.existsSync(file)) continue;
      const id = path.basename(folder);
      if (byId.has(id)) {
        warnings.push(`skill "${id}" from ${byId.get(id).source}/ replaces the one in ${src.rel}/`);
        continue;
      }
      const { fields, body } = parseFrontmatter(fs.readFileSync(file, "utf8"));
      const hidden = fields["disable-model-invocation"] === "true" || fields["opencode/autoinvoke"] === "false";
      byId.set(id, { source: src.rel, skill: { id, name: fields.name || id, description: fields.description ?? "", autoinvoke: !hidden, path: file, content: body } });
    }
  }
  return [...byId.values()].map((v) => v.skill);
}

function readDir(root, rel) {
  const dir = path.join(root, rel);
  return fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((n) => n.endsWith(".md")).sort().map((n) => ({ id: n.slice(0, -3), ...parseFrontmatter(fs.readFileSync(path.join(dir, n), "utf8")) }))
    : [];
}

export function loadBrigadev({ root, options = {} }) {
  const warnings = [];
  const skills = readSkills(root, warnings);
  const agentFiles = readDir(root, "agents");
  const config = JSON.parse(fs.readFileSync(path.join(root, "profiles.json"), "utf8"));
  const errors = validateConfig(config, agentFiles.map((a) => a.id));
  if (errors.length) throw new Error(`profiles.json is invalid: ${errors.join("; ")}`);

  const profile = options.profile ?? config.default;
  const models = config.profiles[profile];
  if (!models) throw new Error(`no profile "${profile}" (defined: ${Object.keys(config.profiles).join(", ")})`);
  const chosen = { ...models };
  for (const [role, spec] of Object.entries(options.models ?? {})) {
    if (!(role in config.roles)) throw new Error(`unknown role "${role}" in models (roles: ${Object.keys(config.roles).join(", ")})`);
    parseModel(spec);
    chosen[role] = spec;
  }
  const roleOf = Object.fromEntries(Object.entries(config.roles).flatMap(([role, ids]) => ids.map((id) => [id, role])));

  const agents = agentFiles.map((a) => ({
    id: a.id,
    description: a.fields.description,
    mode: a.fields.mode || "subagent",
    model: parseModel(chosen[roleOf[a.id]]),
    permissions: a.permissions,
    system: a.body.trim() ? a.body : undefined,
  }));
  const commands = readDir(root, "commands").map((c) => ({ name: c.id, description: c.fields.description, agent: c.fields.agent || undefined, template: c.body.trim() }));
  return { profile, skills, agents, commands, warnings };
}
