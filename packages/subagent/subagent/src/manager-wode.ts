import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import type { ContentBlock, MessageSource } from '@deepseek-ai/dsh-llm'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type { WodePresetScope } from '@deepseek-ai/dsh-agent-preset-registry'
import { epochStopReason } from './lifecycle.ts'
import { snapshotSubagentDescriptor } from './descriptor.ts'
import type { ContinuableSubagentDescriptorData } from './descriptor.ts'
import { SubagentError } from './error.ts'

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

export function wodeShouldWakeOfflineParent(ownEvents: readonly SessionEvent[]): boolean {
  return epochStopReason(ownEvents) === 'completed'
}

export async function wodeDeliverSettlementToOfflineParent(
  managerCtx: Context,
  root: Agent,
  parentId: SessionId,
  content: ContentBlock[],
  source: MessageSource,
  controller: AbortController,
  parentClosing: Promise<unknown> | undefined,
  shouldWake: (signal: AbortSignal) => Promise<boolean>,
  deliver: (root: Agent, targetId: SessionId, content: ContentBlock[], source: MessageSource, signal: AbortSignal) => Promise<unknown>,
  waitForSlot: (signal: AbortSignal) => Promise<void>,
  isClosing: () => boolean,
  warn: (text: string) => void,
  childId: SessionId,
): Promise<void> {
  if (parentId === root.id || isClosing()) return
  const disposeRoot = managerCtx.on('agent/disposed', ({ agent }) => {
    if (agent === root) controller.abort()
  })
  try {
    if (parentClosing !== undefined) {
      await Promise.allSettled([parentClosing])
      if (controller.signal.aborted || isClosing()) return
    }
    if (!await shouldWake(controller.signal)) return
    while (true) {
      if (controller.signal.aborted || isClosing()) return
      try {
        await deliver(root, parentId, content, source, controller.signal)
        return
      } catch (error: unknown) {
        if (controller.signal.aborted || isClosing()) return
        if (error instanceof SubagentError && error.code === 'ACTIVATION_LIMIT_REACHED') {
          await waitForSlot(controller.signal)
          continue
        }
        throw error
      }
    }
  } catch (error: unknown) {
    if (controller.signal.aborted || isClosing()) return
    if (error instanceof SubagentError && (
      error.code === 'DRAINING'
      || error.code === 'CONTINUATION_UNAVAILABLE'
      || error.code === 'NOT_RESUMABLE'
    )) return
    warn(`subagent "${childId}" settlement notice was not delivered to its offline parent: ${String(error)}`)
  } finally {
    disposeRoot()
  }
}
