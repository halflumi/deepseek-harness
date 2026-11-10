import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection-cache'
import { SubagentError } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-workspace'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { WodeSessionDeleteValue } from './types.ts'

export class WodeSessionDeletion {
  private readonly handles = new Map<SessionId, AgentHandle>()
  private readonly deleting = new Set<SessionId>()
  private readonly blocking = new Set<SessionId>()

  constructor(private readonly ctx: Context) {
    ctx.on('agent/disposed', ({ agent }) => {
      if (this.handles.get(agent.id)?.agent === agent) this.handles.delete(agent.id)
    })
    ctx.on('agent/pre-step', ({ agent }, next) => this.blocking.has(agent.id)
      ? Promise.resolve({ kind: 'reject' as const })
      : next())
  }

  wodeErrorFor(sessionId: SessionId): RemoteError<'session/agent-busy'> | undefined {
    return this.deleting.has(sessionId)
      ? new RemoteError('session/agent-busy', 'This session is being deleted', { reason: 'session deletion is in progress' })
      : undefined
  }

  wodeAssertAvailable(sessionId: SessionId): void {
    const error = this.wodeErrorFor(sessionId)
    if (error !== undefined) throw error
  }

  async wodeCapture(sessionId: SessionId, operation: () => Promise<AgentHandle>): Promise<Agent> {
    const handle = await operation()
    this.handles.set(sessionId, handle)
    return handle.agent
  }

  async wodeDelete(
    sessionId: SessionId,
    serialize: (operation: () => Promise<WodeSessionDeleteValue>) => Promise<WodeSessionDeleteValue>,
  ): Promise<WodeSessionDeleteValue> {
    this.wodeAssertAvailable(sessionId)
    const persistence = this.ctx.get('sessionPersistence')
    if (persistence !== undefined && !persistence.wodeSupportsDelete()) {
      throw new RemoteError('gateway/internal', 'Session persistence backend does not support deletion', {})
    }
    const ids = new Set<SessionId>([sessionId])
    this.deleting.add(sessionId)
    try {
      return await serialize(async () => {
        const records = await this.ctx.sessionQuery.listSessions()
        const root = records.find(record => record.header.id === sessionId)?.header
        if (root?.origin === 'subagent') {
          throw new RemoteError('session/agent-busy', 'Delete the parent conversation to remove its subagent sessions', {
            reason: 'subagent lifecycle belongs to its parent conversation',
          })
        }
        addDescendants(ids, records.map(record => record.header))
        for (const id of ids) this.deleting.add(id)
        await this.requireIdle(ids)
        for (const id of ids) this.blocking.add(id)
        const live = this.ctx.agents.get(sessionId)
        if (live !== undefined) {
          const handle = this.handles.get(sessionId)
          if (handle?.agent !== live) {
            throw new RemoteError('session/agent-busy', 'This session is managed outside the Session controller', {
              reason: 'the Session controller does not own this Agent lifecycle',
            })
          }
          try {
            await this.ctx.get('subagents')?.drainDescendants([live], true)
          } catch (error) {
            if (error instanceof SubagentError && error.code === 'WODE_SESSION_ACTIVE') throw activeWork()
            throw error
          }
          await handle.dispose()
        }
        addDescendants(ids, (await this.ctx.sessionQuery.listSessions()).map(record => record.header))
        for (const id of ids) {
          this.deleting.add(id)
          this.blocking.add(id)
        }
        await this.requireIdle(ids)
        const ordered = [...ids].reverse()
        for (const id of ordered) {
          if (this.ctx.agents.get(id) !== undefined) {
            throw new RemoteError('session/agent-busy', 'Stop running work before deleting this session', {
              reason: 'a subagent is still active',
            })
          }
        }
        const cache = this.ctx.get('sessionProjectionCache')
        for (const id of ordered) {
          const attached = this.ctx.sessions.get(id)
          if (attached !== undefined) await this.ctx.sessions.flush(attached)
          cache?.wodeSuppressWrites(id)
          this.ctx.sessions.wodeDetach(id)
        }
        for (const id of ordered) {
          await this.ctx.get('sessionPersistence')?.wodeDelete(id)
          await cache?.wodeDelete(id)
          await this.ctx.workspaceRegistry.wodeForgetSession(id)
          this.ctx.emit('api-session/removed', id, true)
        }
        return { deletedSessionIds: [...ids] }
      })
    } finally {
      for (const id of ids) {
        this.blocking.delete(id)
        this.deleting.delete(id)
      }
    }
  }

  private async requireIdle(ids: ReadonlySet<SessionId>): Promise<void> {
    for (const id of ids) {
      const activity = await this.ctx.waterfall('workspace/session-activity', { sessionId: id }, () => Promise.resolve([]))
      if (activity.length > 0) throw activeWork()
    }
    if ([...ids].some(id => this.ctx.agents.get(id)?.status === 'running')) throw activeWork()
  }
}

function activeWork(): RemoteError<'session/agent-busy'> {
  return new RemoteError('session/agent-busy', 'Stop running work and remove scheduled tasks before deleting this session', {
    reason: 'the session or its subagents still have active work',
  })
}

function addDescendants(ids: Set<SessionId>, headers: readonly SessionHeader[]): void {
  for (;;) {
    const before = ids.size
    for (const header of headers) {
      if (header.origin === 'subagent' && header.parentSession !== undefined && ids.has(header.parentSession)) {
        ids.add(header.id)
      }
    }
    if (ids.size === before) return
  }
}
