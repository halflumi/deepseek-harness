import type { Volatile } from '@deepseek-ai/cordis'
// WODE-START
import type { WodeDefaultModel } from './index-wode.ts'
// WODE-END
/** Public preset roster and selection configuration. */
/** One declared preset and its current activation failure, if any. */
export interface AgentPreset {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly order?: number
  readonly broken?: string
// WODE-START
  readonly defaultModel?: WodeDefaultModel
  readonly userInvocable?: boolean
// WODE-END
}

/** Registry selection policy. */
export interface Config {
  /** Deployment default when the caller omits a preset. */
  default: string
  /** User-selected default; edited through Settings. */
  selectedDefault: Volatile<string | undefined>
}
