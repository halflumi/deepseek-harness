import type { Context } from '@deepseek-ai/cordis'
import type { AgentOptions } from '@deepseek-ai/dsh-agent'
import type { ScopeKey } from '@deepseek-ai/dsh-scope'
import type { PresetDefinition } from './definition.ts'
import type { AgentPreset } from './preset.ts'
import type { AgentPresetRow } from './types.ts'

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
