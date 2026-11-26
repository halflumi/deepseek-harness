import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { wodeIsSessionOrAncestorArchived } from '../contract/wode-archived.ts'

export function wodeInputArchived(ctx: Context, sessionId: SessionId, directParentId?: SessionId): boolean {
  const archived = ctx.get('workspaces')?.list.getSnapshot().archivedSessionIds
  if (archived === undefined || archived.length === 0) return false
  const byId = ctx.get('sessions')?.list.getSnapshot().byId ?? {}
  return wodeIsSessionOrAncestorArchived(sessionId, archived, byId, directParentId)
}
