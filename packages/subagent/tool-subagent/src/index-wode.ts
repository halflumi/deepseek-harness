import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AgentPreset, AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

export function wodeRequirePresetRegistry(ctx: Context): AgentPresetRegistry {
  const presets = ctx.get('agentPresets')
  if (presets === undefined) throw new Error('tool-subagent: agent preset selection requires the agent-presets service')
  return presets
}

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
  const name = `tool:${toolName}:preset-catalog`
  const catalogs = new WeakMap<Agent, ReadonlyMap<string, AgentPreset>>()
  const visibleAgent = (context: AssembleContext): Agent | undefined => {
    const definition = getMountedDefinition()
    if (context.agent === undefined || definition === undefined
      || ctx.tools.get(toolName, context.scope, context.toolSet) !== definition) return undefined
    return context.agent
  }
  const render = (context: AssembleContext): string => {
    const agent = visibleAgent(context)
    if (agent === undefined) return ''
    const presets = catalogs.get(agent)
    const rows = choices.map((id) => {
      const preset = presets?.get(id)
      const description = preset?.description
      return `- ${id}${formatDefaultModel(preset)}${description ? `: ${description}` : ''}`
    })
    return `Configured subagents for \`${toolName}\`:\n${rows.join('\n')}`
  }
  ctx.systemPrompt.context({
    name,
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    required: true,
    interpolate: false,
    text: render,
  })
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembly = await next()
    const agent = visibleAgent(context)
    if (agent === undefined) return assembly
    catalogs.set(agent, await wodeRequirePresetRegistry(ctx).wodeResolveConfiguredPresets(choices, agent))
    const catalog = assembly.contexts.find(entry => entry.name === name)
    if (catalog !== undefined) catalog.text = render(context)
    return assembly
  })
}
