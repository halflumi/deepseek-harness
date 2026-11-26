import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'

export function wodeIsSessionOrAncestorArchived(
  sessionId: SessionId | undefined,
  archivedSessionIds: readonly SessionId[],
  byId: Readonly<Record<SessionId, Pick<SessionSummary, 'origin' | 'parentId'>>>,
  directParentId?: SessionId | undefined,
): boolean {
  if (sessionId === undefined || archivedSessionIds.length === 0) return false
  const visited = new Set<SessionId>()
  let current: SessionId | undefined = sessionId
  while (current !== undefined && !visited.has(current)) {
    if (archivedSessionIds.includes(current)) return true
    visited.add(current)
    const row = byId[current]
    if (row === undefined) {
      current = current === sessionId ? directParentId : undefined
    } else if (row.origin === 'subagent') {
      current = row.parentId ?? (current === sessionId ? directParentId : undefined)
    } else {
      break
    }
  }
  return false
}
