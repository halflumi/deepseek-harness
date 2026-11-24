import { type ComponentProps, useEffect, useMemo, useRef, useState } from 'react'
import clsx from 'clsx'
import { AnimatedRows, HoverCardGroup, IconArchiveOutlineRegular, IconTriangleRightFillRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { WorkspaceBrowserProps } from '../contract/slots.ts'
import type { ArchivedFilter } from '../tree.ts'
import { deriveFlat, orderByRecency } from '../tree.ts'
import { SessionNodeItem } from './Rows.tsx'
import css from './WorkspaceBrowser.module.css'
import rowCss from './Rows.module.css'
import wodeCss from './wode-archive-section.module.css'

const ARCHIVED_LABEL = 'Archived'

type SessionRowId = ComponentProps<typeof SessionNodeItem>['node']['id']

type ArchiveProps = Pick<WorkspaceBrowserProps, 'useSessionStatus' | 'usePanelInfo'> &
  Omit<ComponentProps<typeof SessionNodeItem>, 'node' | 'currentId' | 'now' | 'drag' | 'onReveal' | 'wodeWorkspaceLabel'> & {
    list: SessionListState
    workspaces: readonly WorkspaceView[]
    archivedSessionIds: readonly SessionRowId[]
    archivedFilter: ArchivedFilter
    setArchivedFilter: (filter: ArchivedFilter) => void
    batchSize: number
    workspaceReady: boolean
    revealSessionId?: SessionRowId | undefined
    onSessionRevealed?: ((sessionId: SessionRowId) => void) | undefined
  }

export function WodeArchiveSection({
  list, workspaces, archivedSessionIds, archivedFilter, setArchivedFilter, batchSize, workspaceReady,
  revealSessionId, onSessionRevealed,
  useSessionStatus, usePanelInfo, ...rowProps
}: ArchiveProps) {
  const statuses = useSessionStatus(s => s)
  const panelActive = usePanelInfo(info => info.activePanelId !== null)
  const rows = useMemo(() => deriveFlat(list, orderByRecency(archivedSessionIds, list.byId), {
    archivedSessionIds, pinnedSessionIds: [], archivedFilter: 'only',
  }, statuses), [list, archivedSessionIds, statuses])
  const labels = useMemo(() => new Map(workspaces.flatMap(workspace =>
    workspace.sessionIds.map(id => [id, workspace.title] as const))), [workspaces])
  const expanded = archivedFilter !== 'default'
  const revealInArchived = revealSessionId !== undefined && archivedSessionIds.includes(revealSessionId)
  useEffect(() => {
    if (revealInArchived && !expanded) setArchivedFilter('show')
  }, [revealInArchived, expanded, setArchivedFilter])
  const headerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (expanded && !revealInArchived) headerRef.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded, revealInArchived])
  const currentId = panelActive ? undefined : Object.values(list.byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
  const { t } = rowProps
  if (rows.length === 0) return archivedFilter === 'only' ? (
    <div className={css.emptyState} data-row-key="wode:archive-empty">
      <IconArchiveOutlineRegular size={24} />
      <div>{t('empty.noneArchived')}</div>
      <button type="button" className={css.emptyAction} onClick={() => { setArchivedFilter('default') }}>
        {t('empty.viewOthers')}
      </button>
    </div>
  ) : null
  return (
    <HoverCardGroup className={clsx(css.treeBody, wodeCss.archiveSection)}>
      <button ref={headerRef} type="button" className={clsx(rowCss.projectRow, wodeCss.header)} aria-expanded={expanded}
        onClick={() => { setArchivedFilter(expanded ? 'default' : 'show') }}>
        <span className={clsx(rowCss.slot, rowCss.folder)} aria-hidden="true"><IconArchiveOutlineRegular size={16} /></span>
        <span className={clsx(rowCss.slot, rowCss.chevron)} aria-hidden="true">
          <IconTriangleRightFillRegular className={clsx(rowCss.arrow, expanded && rowCss.arrowOpen)} />
        </span>
        <span className={rowCss.projectText}><span className={rowCss.title}>{ARCHIVED_LABEL}</span></span>
        <span className={wodeCss.count}>{rows.length}</span>
      </button>
      {expanded && <ArchiveRows rows={rows} labels={labels} batchSize={batchSize}
        revealSessionId={revealInArchived ? revealSessionId : undefined} onSessionRevealed={onSessionRevealed}
        ready={list.phase === 'ready' && workspaceReady} currentId={currentId} rowProps={rowProps} />}
    </HoverCardGroup>
  )
}

function ArchiveRows({ rows, labels, batchSize, revealSessionId, onSessionRevealed, ready, currentId, rowProps }: {
  rows: ReturnType<typeof deriveFlat>
  labels: ReadonlyMap<SessionRowId, string>
  batchSize: number
  revealSessionId?: SessionRowId | undefined
  onSessionRevealed?: ((sessionId: SessionRowId) => void) | undefined
  ready: boolean
  currentId: string | undefined
  rowProps: Omit<ComponentProps<typeof SessionNodeItem>, 'node' | 'currentId' | 'now' | 'drag' | 'onReveal' | 'wodeWorkspaceLabel'>
}) {
  const [watermark, setWatermark] = useState(batchSize)
  const revealRequired = revealSessionId === undefined ? 0 : rows.findIndex(node => node.id === revealSessionId) + 1
  if (revealRequired > watermark) setWatermark(revealRequired)
  const effectiveWatermark = Math.max(watermark, revealRequired)
  const now = Date.now()
  const visible = rows.slice(0, effectiveWatermark)
  const { t } = rowProps
  return <>
    <AnimatedRows className={clsx(css.list, css.flatList)} role="tree" label={ARCHIVED_LABEL}
      rowKeys={visible.map(node => 'session:' + node.id)} ready={ready} resetKey={String(effectiveWatermark)}>
      {visible.map(node => <SessionNodeItem key={node.id} {...rowProps} node={node} currentId={currentId}
        onReveal={node.id === revealSessionId && onSessionRevealed !== undefined ? () => { onSessionRevealed(node.id) } : undefined}
        now={now} wodeWorkspaceLabel={labels.get(node.id) || (node.cwd ? workspaceTitleOf(node.cwd) : '') || t('group.ungrouped')} />)}
    </AnimatedRows>
    {rows.length > batchSize && <button type="button" className={css.sessionOverflowButton}
      onClick={() => { setWatermark(effectiveWatermark >= rows.length ? batchSize : effectiveWatermark + batchSize) }}>
      {effectiveWatermark >= rows.length ? t('sessions.collapse') : t('sessions.expand', { n: rows.length - visible.length })}
    </button>}
  </>
}
