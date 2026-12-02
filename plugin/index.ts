// The brigadev OpenCode plugin. Registers brigadev's skills, the vendored grill-with-ui, Matt
// Pocock's skills, the role agents (with the chosen profile's models) and the /ship and /grill
// commands. All the decisions live in load.mjs; this file only hands them to OpenCode.
//
// Options (opencode.jsonc): { "package": "...", "options": { "profile": "balanced", "models": { "implement": "provider/model" } } }
import path from "node:path"
import { Plugin } from "@opencode/plugin"
import { loadBrigadev, expandCommand } from "./load.mjs"

const root = path.resolve(import.meta.dirname, "..")

export default Plugin.define({
  id: "brigadev",
  async setup(ctx) {
    const b = loadBrigadev({ root, options: (ctx.options ?? {}) as { profile?: string; models?: Record<string, string> } })
    for (const w of b.warnings) console.warn(`brigadev: ${w}`)

    // A skill already defined by the project or the user's own folders wins over the bundled copy.
    await ctx.skill.transform((editor) => {
      for (const s of b.skills) if (!editor.get(s.id)) editor.add(s as any)
    })

    await ctx.agent.transform((editor) => {
      for (const a of b.agents) {
        editor.update(a.id, (agent: any) => {
          agent.description = a.description
          agent.mode = a.mode
          agent.model = a.model
          agent.permissions = [...(agent.permissions ?? []), ...a.permissions]
          if (a.system) agent.system = a.system
        })
      }
    })

    await ctx.command.transform((editor) => {
      for (const c of b.commands) {
        editor.add({
          name: c.name,
          description: c.description,
          execute: async ({ sessionID, prompt, delivery }) => {
            if (c.agent) await ctx.session.switchAgent({ sessionID, agent: c.agent })
            await ctx.session.prompt({ ...prompt, sessionID, delivery, text: expandCommand(c.template, prompt.text) })
          },
        })
      }
    })

    console.info(`brigadev: profile ${b.profile}, ${b.skills.length} skills, ${b.agents.length} agents, ${b.commands.length} commands`)
  },
})
