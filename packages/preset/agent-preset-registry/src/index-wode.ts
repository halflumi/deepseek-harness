import type { Context } from '@deepseek-ai/cordis'
import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { PresetDefinition } from './definition.ts'
import type { AgentPreset } from './preset.ts'
import type { AgentPresetRow } from './types.ts'
import { wodeIsWorkspacePreset } from './display.ts'
import { wodeParseWorkspaceRef, type WodeWorkspacePresets } from './wode-workspace.ts'

export type WodeDefaultModel = Readonly<Required<Pick<AgentOptions, 'provider' | 'model'>> & Pick<AgentOptions, 'reasoningEffort'>>

export interface WodePresetScope extends AsyncDisposable {
  readonly key: ScopeKey
  readonly preset: AgentPreset
  mount(ctx: Context): Promise<AgentPreset>
}

export function wodePresetFields(definition: PresetDefinition): Pick<AgentPreset, 'defaultModel' | 'userInvocable'> {
  return {
    ...(definition.defaultModel === undefined ? {} : { defaultModel: { ...definition.defaultModel } }),
    ...(definition.userInvocable === undefined ? {} : { userInvocable: definition.userInvocable }),
  }
}

export function wodePresetMetadata(definition: PresetDefinition): AgentPreset {
  const { id, name, description, order } = definition
  return { id,
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
    ...(order === undefined ? {} : { order }),
    ...wodePresetFields(definition),
  }
}

async function availableRecords<R>(
  read: () => Promise<ReadonlyMap<string, R>>,
  unavailableCode: string,
): Promise<ReadonlyMap<string, R> | undefined> {
  try { return await read() }
  catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === unavailableCode) return undefined
    throw error
  }
}

export async function wodeConfiguredPresets<R extends { readonly config: PresetDefinition }>(
  ids: readonly string[],
  globals: ReadonlyMap<string, R>,
  workspacePath: string | undefined,
  workspaces: WodeWorkspacePresets<R>,
  resolveQualified: (id: string) => Promise<ReadonlyMap<string, R>>,
): Promise<ReadonlyMap<string, AgentPreset>> {
  const needsWorkspace = ids.some(id => !globals.has(id) && !wodeIsWorkspacePreset(id))
  const records = !needsWorkspace || workspacePath === undefined ? undefined
    : await availableRecords(async () => (await workspaces.reconcile(workspacePath)).records, 'ENOENT')
  const locals = new Map<string, R>()
  for (const [id, record] of records ?? []) locals.set(wodeParseWorkspaceRef(id).id, record)
  const presets = new Map<string, AgentPreset>()
  for (const id of ids) {
    const record = globals.get(id) ?? (wodeIsWorkspacePreset(id)
      ? (records?.get(id) ?? (await availableRecords(() => resolveQualified(id), 'agent-preset/invalid'))?.get(id))
      : locals.get(id))
    if (record !== undefined) presets.set(id, wodePresetMetadata(record.config))
  }
  return presets
}

export function wodeRosterRow(row: AgentPreset & { isDefault: boolean }): AgentPresetRow {
  const { defaultModel: _defaultModel, ...roster } = row
  return roster
}

export function wodePresetScopeAccess(
  preset: AgentPreset,
  bind: (ctx: Context) => Promise<void>,
  disposed: () => boolean,
): Pick<WodePresetScope, 'preset' | 'mount'> {
  return { preset, mount: async (ctx) => {
    if (disposed()) throw new Error('Cannot mount a disposed preset scope lease')
    await bind(ctx)
    return preset
  } }
}
