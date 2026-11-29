import { useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionProjectionSnapshot, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SubagentCatalogEntry } from '@deepseek-ai/dsh-subagent/client'
import type { AgentPresetRow } from '@deepseek-ai/dsh-agent-preset-registry/types'
import { presetDisplayText, wodePresetDisplayId } from '@deepseek-ai/dsh-agent-preset-registry/display'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-agent-preset/client'

export interface WodeSubagentPresetCatalog {
  list: (sessionId: SessionId) => Promise<readonly AgentPresetRow[]>
  name: (preset: AgentPresetRow) => string
}

export function wodeSubagentPresetCatalog(ctx: Context): WodeSubagentPresetCatalog {
  const t = ctx.locale.bind('settings.agentPreset')
  return {
    async list(sessionId) {
      const agentPresets = ctx.get('remote.agentPresets') as Context['remote']['agentPresets'] | undefined
      if (agentPresets === undefined) return []
      try {
        const result = await agentPresets.list({ sessionId })
        if (result.ok) return result.value.presets
        if (result.error.code !== 'gateway/invocation-unavailable') {
          ctx.logger.warn(`agentPresets.list failed: ${result.error.code}: ${result.error.message}`)
        }
      } catch (error) {
        ctx.logger.error(error)
      }
      return []
    },
    name: preset => presetDisplayText(preset, t).name,
  }
}

export function useWodeSubagentPresetNames(
  catalog: WodeSubagentPresetCatalog,
  sessionId: SessionId,
  open: boolean,
): ReadonlyMap<string, string> {
  const [presets, setPresets] = useState<readonly AgentPresetRow[]>([])
  useEffect(() => {
    if (!open) return
    let current = true
    void catalog.list(sessionId).then((value) => {
      if (current) setPresets(value)
    })
    return () => { current = false }
  }, [catalog, sessionId, open])
  return new Map(presets.map(preset => [preset.id, catalog.name(preset)]))
}

export function useWodeSubagentLabelProjections(
  enabled: boolean,
  entries: readonly SubagentCatalogEntry[],
  summaries: Readonly<Record<SessionId, SessionSummary>>,
  catalogs: Readonly<Record<SessionId, Pick<SessionProjectionSnapshot, 'state'>>>,
  refresh: (sessionId: SessionId) => void,
): void {
  const requested = useRef(new Set<SessionId>())
  useEffect(() => {
    if (!enabled) return
    for (const entry of entries) {
      const summary = summaries[entry.id]
      if (entry.mode === 'external' || summary?.formatStatus === 'migration-required'
        || catalogs[entry.id]?.state === 'migration-required'
        || (summary?.projectionValues?.agentPreset !== undefined && summary.projectionValues.modelSelection !== undefined)
        || requested.current.has(entry.id)) continue
      requested.current.add(entry.id)
      refresh(entry.id)
    }
  }, [enabled, entries, summaries, catalogs, refresh])
}

export function wodeSubagentMetadata(
  values: SessionSummary['projectionValues'],
  names: ReadonlyMap<string, string>,
): string | undefined {
  const presetId = values?.agentPreset
  const preset = typeof presetId === 'string' ? names.get(presetId) ?? wodePresetDisplayId(presetId) : undefined
  const selection = values?.modelSelection
  const model = selection?.lastUsed?.model ?? selection?.next?.model
  return [preset, model].filter(value => value !== undefined).join(' · ') || undefined
}

export function wodeSubagentSecondaryLabel(
  values: SessionSummary['projectionValues'],
  names: ReadonlyMap<string, string>,
  sessionLabel: string | undefined,
): string | undefined {
  const metadata = wodeSubagentMetadata(values, names)
  return [metadata, sessionLabel].filter(value => value !== undefined).join(' · ') || undefined
}
