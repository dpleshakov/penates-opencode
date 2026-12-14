/**
 * The plugin entry: the thin glue between the adapter and the OpenCode
 * plugin SDK. Everything testable — the tool contracts as data, the mapping
 * onto core calls, session facts — lives in adapter.ts; this file wires.
 */

import { Plugin } from "@opencode/plugin"

import { NAMESPACE_DESCRIPTION, TOOL_SPECS, sessionFactsOf } from "./adapter.ts"
import { Vault, defaultVaultRoot } from "./core/index.ts"

export default Plugin.define({
  id: "vault",
  async setup(ctx) {
    const vault = new Vault({ root: defaultVaultRoot() })
    await ctx.tool.transform((editor) => {
      editor.namespace({ name: "vault", description: NAMESPACE_DESCRIPTION })
      for (const tool of TOOL_SPECS) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input,
          options: { namespace: "vault", codemode: true },
          execute: async (input, context) => {
            const session = sessionFactsOf(await ctx.session.get({ sessionID: context.sessionID }))
            if (tool.action !== undefined) {
              await ctx.permission.assert({
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: "tool", messageID: context.messageID, id: context.id },
                action: tool.action,
                resources: [vault.root],
                save: [vault.root],
              })
            }
            return { content: await tool.run(input, session, vault) }
          },
        })
      }
    })
  },
})
