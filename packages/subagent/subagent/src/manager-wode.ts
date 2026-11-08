import type { Context } from '@deepseek-ai/cordis'
import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import type { WodePresetScope } from '@deepseek-ai/dsh-agent-preset-registry'
import { snapshotSubagentDescriptor } from './descriptor.ts'
import type { ContinuableSubagentDescriptorData } from './descriptor.ts'

export async function wodePrepareChildPreset(
  ctx: Context,
  id: string | undefined,
  resolved: AgentOptions,
  requested: AgentOptions | undefined,
  descriptor: ContinuableSubagentDescriptorData,
  signal: AbortSignal,
): Promise<(AsyncDisposable & {
  readonly lease: WodePresetScope
  readonly agentOptions: AgentOptions
  readonly descriptor: ContinuableSubagentDescriptorData
}) | undefined> {
  if (id === undefined) return undefined
  const presets = ctx.get('agentPresets')
  if (presets === undefined) return undefined
  const provider = requested?.provider
  const model = requested?.model
  const reasoningEffort = requested?.reasoningEffort
  const hasEffort = requested !== undefined && Object.hasOwn(requested, 'reasoningEffort')
  const lease = await presets.acquireScope(id)
  try {
    signal.throwIfAborted()
    const defaults = lease.preset.defaultModel
    const agentOptions: AgentOptions = { ...resolved }
    if (defaults !== undefined) {
      agentOptions.provider = defaults.provider
      agentOptions.model = defaults.model
      if (defaults.reasoningEffort === undefined) delete agentOptions.reasoningEffort
      else agentOptions.reasoningEffort = defaults.reasoningEffort
    }
    const baseProvider = agentOptions.provider
    const baseModel = agentOptions.model
    if (provider !== undefined) agentOptions.provider = provider
    if (model !== undefined) agentOptions.model = model
    if (hasEffort) {
      if (reasoningEffort === undefined) delete agentOptions.reasoningEffort
      else agentOptions.reasoningEffort = reasoningEffort
    } else if (agentOptions.provider !== baseProvider || agentOptions.model !== baseModel) {
      delete agentOptions.reasoningEffort
    }
    if (defaults !== undefined || provider !== undefined || model !== undefined || reasoningEffort !== undefined) {
      const llm = ctx.get('llm')
      if (llm === undefined) {
        throw new Error('cannot resolve the selected child LLM route because the `llm` service is unavailable')
      }
      if (agentOptions.provider === undefined || agentOptions.model === undefined) {
        throw new Error('cannot select child LLM values without an effective provider and model')
      }
      await llm.resolveCallConfig({
        provider: agentOptions.provider,
        model: agentOptions.model,
        ...agentOptions.reasoningEffort === undefined ? {} : { reasoningEffort: agentOptions.reasoningEffort },
      }, signal)
      signal.throwIfAborted()
    }
    const identity = { mode: descriptor.mode, provider: descriptor.provider, label: descriptor.label }
    return {
      lease,
      agentOptions,
      descriptor: snapshotSubagentDescriptor({
        ...identity,
        ...agentOptions.provider === undefined ? {} : { agentProvider: agentOptions.provider },
        ...agentOptions.model === undefined ? {} : { agentModel: agentOptions.model },
        ...agentOptions.reasoningEffort === undefined ? {} : { agentReasoningEffort: agentOptions.reasoningEffort },
      }),
      [Symbol.asyncDispose]: () => lease[Symbol.asyncDispose](),
    }
  } catch (error) {
    await lease[Symbol.asyncDispose]()
    throw error
  }
}
