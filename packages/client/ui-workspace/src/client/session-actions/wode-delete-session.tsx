import { useRef, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { Button, IconTrashOutlineRegular, Modal, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { UiWorkspace } from '../navigation.ts'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import css from '../rows/Rows.module.css'
import browserCss from '../rows/WorkspaceBrowser.module.css'

export function wodeInstallSessionDeletion(ctx: Context, workspace: UiWorkspace, sessions: ISessions) {
  const request = createSnapshotStore<{ sessionId: SessionId; displayTitle: string } | null>(null)
  const subscribe = (listener: () => void) => request.subscribe(listener)
  const getSnapshot = () => request.getSnapshot()
  ctx.get('remote')?.$on('api-session/removed', (sessionId: SessionId, wodePermanent?: boolean) => {
    if (wodePermanent) workspace.wodeHandleSessionDeleted(sessionId)
  })
  function WodeDeleteRow({ sessionId, useSessionAccess }: PropsRuntime<'sidebar.workspaces.session.row.action'>) {
    const allowed = useSessionAccess(sessionId, 'session/wodeDelete')
    if (!allowed) return null
    return (
      <Tooltip label="Delete" side="bottom" align="end" delayMs={500} portal>
        <button type="button" className={css.iconButton} aria-label="Delete session"
          onClick={() => {
            request.set({ sessionId, displayTitle: sessions.list.getSnapshot().byId[sessionId]?.displayTitle ?? sessionId })
          }}>
          <IconTrashOutlineRegular size={14} />
        </button>
      </Tooltip>
    )
  }
  function WodeDeleteOverlay() {
    const pending = useSyncExternalStore(subscribe, getSnapshot)
    if (pending === null) return null
    return <WodeDeleteForm key={pending.sessionId} {...pending} />
  }
  function WodeDeleteForm({ sessionId, displayTitle }: { sessionId: SessionId; displayTitle: string }) {
    const busy = useRef(false)
    const [deleting, setDeleting] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const close = () => { if (!busy.current) request.set(null) }
    const confirm = async () => {
      if (busy.current) return
      busy.current = true
      setDeleting(true)
      setError(null)
      try {
        await workspace.wodeDeleteSession(sessionId)
        request.set(null)
      } catch (reason) {
        setError(`Could not delete the session: ${reason instanceof Error ? reason.message : String(reason)}`)
      } finally {
        busy.current = false
        setDeleting(false)
      }
    }
    return (
      <Modal open onClose={close} closeLabel="Close" title="Delete session?"
        description={`This deletes "${displayTitle}" and its subagent sessions.`}
        footer={<>
          <Button variant="outline" disabled={deleting} onClick={close}>Cancel</Button>
          <Button variant="outline" className={browserCss.deleteAction} disabled={deleting} onClick={() => { void confirm() }}>Delete</Button>
        </>}>
        {deleting && <div className={browserCss.deleteStatus} role="status">Deleting…</div>}
        {error !== null && <div className={browserCss.renameError} role="alert">{error}</div>}
      </Modal>
    )
  }
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'workspace.wode-session-delete',
  }, WodeDeleteOverlay))
  return WodeDeleteRow
}
