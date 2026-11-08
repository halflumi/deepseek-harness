import type { Context } from '@deepseek-ai/cordis'
import type { AgentPreset } from '@deepseek-ai/dsh-agent-preset-registry'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

function formatDefaultModel(preset: AgentPreset | undefined): string {
  const dm = preset?.defaultModel
  if (dm === undefined) return ''
  const effort = dm.reasoningEffort === undefined ? '' : `, ${dm.reasoningEffort}`
  return ` (preset default: ${dm.provider}/${dm.model}${effort})`
}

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
        const preset = presets?.wodeDescribe(id)
        const description = preset?.description
        return `- ${id}${formatDefaultModel(preset)}${description ? `: ${description}` : ''}`
      })
      return `Configured subagents for \`${toolName}\`:\n${rows.join('\n')}`
    },
  })
}
