import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

export function wodeRegisterPresetCatalog(
  ctx: Context,
  toolName: string,
  choices: readonly string[] | undefined,
  getMountedDefinition: () => ToolDefinition | undefined,
): void {
  if (choices === undefined) return
  ctx.systemPrompt.context({
    name: `tool:${toolName}:preset-catalog`,
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    required: true,
    interpolate: false,
    text: (context) => {
      const definition = getMountedDefinition()
      if (context.agent === undefined || definition === undefined
        || ctx.tools.get(toolName, context.scope, context.toolSet) !== definition) return ''
      const presets = ctx.get('agentPresets')
      const rows = choices.map((id) => {
        const description = presets?.wodeDescribe(id)?.description
        return `- ${id}${description ? `: ${description}` : ''}`
      })
      return `Configured subagents for \`${toolName}\`:\n${rows.join('\n')}`
    },
  })
}
