import z from '@deepseek-ai/schemastery'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'

export const wodePresetFields = {
  defaultModel: (z.object({
    provider: z.string().min(1).required(),
    model: z.string().min(1).required(),
    reasoningEffort: z.string().min(1),
  }) as z<PresetDefinition['defaultModel']>).default(undefined),
  userInvocable: z.boolean(),
}
