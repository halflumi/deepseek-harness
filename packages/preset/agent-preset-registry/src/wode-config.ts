import z from '@deepseek-ai/schemastery'
import type { PresetDefinition } from './definition.ts'

export const wodePresetFields = {
  defaultModel: (z.object({
    provider: z.string().min(1).required(),
    model: z.string().min(1).required(),
    reasoningEffort: z.string().min(1),
  }) as z<PresetDefinition['defaultModel']>).default(undefined),
  userInvocable: z.boolean(),
}

export const wodePresetConfig = z.object({
  id: z.string().required(),
  name: z.string(),
  description: z.string(),
  order: z.number(),
  plugins: z.array(z.any()).required(),
  ...wodePresetFields,
}) as z<PresetDefinition>
