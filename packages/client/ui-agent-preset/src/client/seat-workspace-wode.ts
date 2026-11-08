import type { WodePresetCatalogRequest, AgentPresetRoster } from '@deepseek-ai/dsh-agent-preset-registry/types'
import { wodeIsWorkspacePreset } from '@deepseek-ai/dsh-agent-preset-registry/display'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentPresetStage } from './seat-store.ts'

export class WodeSeatWorkspace {
  private path: string | undefined
  private accepted: Set<string> | undefined

  constructor(private readonly sessionId: SessionId | undefined) {}

  update(path: string | undefined, stage: AgentPresetStage): boolean {
    if (this.sessionId !== undefined || this.path === path) return false
    this.path = path
    this.accepted = undefined
    if (wodeIsWorkspacePreset(stage.id)) this.clear(stage)
    return true
  }

  request(): WodePresetCatalogRequest | undefined {
    return this.sessionId === undefined
      ? this.path === undefined ? undefined : { workspacePath: this.path }
      : { sessionId: this.sessionId }
  }

  canApply(stage: AgentPresetStage): boolean {
    if (stage.id === undefined || !wodeIsWorkspacePreset(stage.id)) return true
    if (this.accepted === undefined) return false
    if (this.accepted.has(stage.id)) return true
    this.clear(stage)
    return false
  }

  reconcile(roster: AgentPresetRoster, stage: AgentPresetStage): void {
    this.accepted = new Set(roster.presets
      .filter(preset => preset.broken === undefined && preset.userInvocable !== false)
      .map(preset => preset.id))
    this.canApply(stage)
  }

  clear(stage: AgentPresetStage): void {
    stage.id = undefined
    stage.introduce = false
  }
}
