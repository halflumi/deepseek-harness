import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
  IconCloseOutlineRegular,
  IconSearchOutlineRegular,
  isBehindModal,
  observeComposition,
} from '@deepseek-ai/dsh-client-ui-primitives'
import css from './WodeChatFindBar.module.css'

const HIGHLIGHT_ALL = 'wode-chat-find'
const HIGHLIGHT_ACTIVE = 'wode-chat-find-active'
const SCROLL_MARGIN = 16
const MUTATION_THROTTLE_MS = 100

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIV', 'DL', 'DT',
  'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
  'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE',
  'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
])

const EXCLUDED_SELECTOR = [
  '[inert]',
  '.sr-only',
  '[class*="visuallyHidden"]',
  '.katex-mathml',
  '[data-code-block-banner]',
  '[data-text-interaction-exclude]',
  '[data-text-interaction-surface]',
  '[data-turn-tail]',
  '[data-turn-process]',
  '[data-shimmer-decoration]',
].join(', ')

interface TextSegment {
  readonly node: Text
  readonly start: number
  readonly end: number
}

interface TextBlock {
  readonly text: string
  readonly segments: readonly TextSegment[]
}

function supportsCustomHighlights(): boolean {
  return typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && 'highlights' in CSS
}

function isMacPlatform(doc: Document): boolean {
  const platform = doc.documentElement.dataset.platform ?? navigator.platform
  return /darwin|mac|iphone|ipad/iu.test(platform)
}

function isPrimaryFindKey(event: KeyboardEvent, mac: boolean): boolean {
  if (event.code !== 'KeyF' || event.altKey || event.shiftKey) return false
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

function isExcludedElement(element: Element): boolean {
  const hiddenAttr = element.getAttribute('hidden')
  if (hiddenAttr !== null && hiddenAttr !== 'until-found') return true
  if (element.matches(EXCLUDED_SELECTOR)) return true
  if (element.getAttribute('aria-hidden') === 'true' && !element.classList.contains('katex-html')) return true
  const view = element.ownerDocument.defaultView
  if (view !== null && view.getComputedStyle(element).display === 'none') return true
  return false
}

function collectTextBlocks(root: HTMLElement): TextBlock[] {
  const blocks: TextBlock[] = []
  let text = ''
  let segments: TextSegment[] = []

  const flush = (): void => {
    if (segments.length === 0) return
    blocks.push({ text, segments })
    text = ''
    segments = []
  }

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node as Text).data
      if (value.length === 0) return
      const start = text.length
      text += value
      segments.push({ node: node as Text, start, end: text.length })
      return
    }
    if (!(node instanceof Element) || isExcludedElement(node)) return
    if (node.tagName === 'BR') {
      text += '\n'
      return
    }
    const isBlock = BLOCK_TAGS.has(node.tagName)
    if (isBlock) flush()
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      walk(child)
    }
    if (isBlock) flush()
  }

  const walkFlowContainer = (container: Element): void => {
    for (let child = container.firstChild; child !== null; child = child.nextSibling) {
      if (!(child instanceof Element)) continue
      if (child.getAttribute('data-slot') === 'conversation.chat.flow') {
        walkFlowContainer(child)
        continue
      }
      if (
        child.hasAttribute('data-chat-flow-key')
        || child.hasAttribute('data-submission-echo')
        || child.hasAttribute('data-pending-steering')
      ) {
        walk(child)
      }
    }
  }

  walkFlowContainer(root)
  flush()
  return blocks
}

function locateOffset(segments: readonly TextSegment[], offset: number, preferEnd: boolean): { node: Text; offset: number } | null {
  let low = 0
  let high = segments.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const seg = segments[mid]
    if (seg === undefined) return null
    if (offset < seg.start) {
      high = mid - 1
    } else if (offset > seg.end || (!preferEnd && offset === seg.end && segments[mid + 1]?.start === offset)) {
      low = mid + 1
    } else {
      return { node: seg.node, offset: offset - seg.start }
    }
  }
  return null
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function findMatches(root: HTMLElement, query: string, matchCase: boolean): Range[] {
  if (query === '') return []
  const pattern = new RegExp(escapeRegExp(query), matchCase ? 'gu' : 'giu')
  const ranges: Range[] = []
  const doc = root.ownerDocument
  for (const block of collectTextBlocks(root)) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(block.text)) !== null) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1
        continue
      }
      const start = locateOffset(block.segments, match.index, false)
      const end = locateOffset(block.segments, match.index + match[0].length, true)
      if (start !== null && end !== null) {
        const range = doc.createRange()
        range.setStart(start.node, start.offset)
        range.setEnd(end.node, end.offset)
        ranges.push(range)
      }
    }
  }
  return ranges
}

function rangeAnchorElement(range: Range): HTMLElement | null {
  const node = range.startContainer
  return node instanceof HTMLElement ? node : node.parentElement
}

function revealHiddenAncestors(range: Range, root: HTMLElement): boolean {
  const anchor = rangeAnchorElement(range)
  if (anchor === null || !root.contains(anchor)) return false
  const untilFound: HTMLElement[] = []
  const closedDetails: HTMLDetailsElement[] = []
  for (let current: HTMLElement | null = anchor; current !== null && current !== root; current = current.parentElement) {
    if (current.getAttribute('hidden') === 'until-found') untilFound.push(current)
    if (current instanceof HTMLDetailsElement && !current.open) closedDetails.push(current)
  }
  if (untilFound.length === 0 && closedDetails.length === 0) return false
  root.closest('[data-conversation-scroll]')?.dispatchEvent(new Event('beforematch'))
  for (const element of untilFound.reverse()) {
    flushSync(() => { element.dispatchEvent(new Event('beforematch')) })
  }
  for (const details of closedDetails.reverse()) details.open = true
  return true
}

function firstVisibleRect(range: Range): DOMRect | null {
  if (typeof range.getClientRects === 'function') {
    const rects = range.getClientRects()
    for (let i = 0; i < rects.length; i++) {
      const rect = rects.item(i)
      if (rect !== null && (rect.width > 0 || rect.height > 0)) return rect
    }
  }
  if (typeof range.getBoundingClientRect === 'function') {
    const bounding = range.getBoundingClientRect()
    if (bounding.width > 0 || bounding.height > 0) return bounding
  }
  return rangeAnchorElement(range)?.getBoundingClientRect() ?? null
}

function scrollScrollportToRect(
  scroller: HTMLElement,
  rect: DOMRect,
  topInset: number,
  bottomInset: number,
): void {
  const box = scroller.getBoundingClientRect()
  const visibleTop = box.top + topInset + SCROLL_MARGIN
  const visibleBottom = box.bottom - bottomInset - SCROLL_MARGIN
  if (visibleBottom <= visibleTop) return
  if (rect.top < visibleTop) {
    scroller.scrollTop += rect.top - visibleTop
  } else if (rect.bottom > visibleBottom) {
    scroller.scrollTop += rect.bottom - visibleBottom
  }
  if (scroller.scrollWidth > scroller.clientWidth) {
    const visibleLeft = box.left + SCROLL_MARGIN
    const visibleRight = box.right - SCROLL_MARGIN
    if (rect.left < visibleLeft) scroller.scrollLeft += rect.left - visibleLeft
    else if (rect.right > visibleRight) scroller.scrollLeft += rect.right - visibleRight
  }
}

function scrollRangeIntoView(range: Range, root: HTMLElement, barHeight: number): void {
  const anchor = rangeAnchorElement(range)
  if (anchor === null || !root.contains(anchor)) return
  const outerScroller = root.closest<HTMLElement>('[data-conversation-scroll]')
    ?? root.parentElement
  if (outerScroller === null) return

  outerScroller.dispatchEvent(new Event('beforematch'))

  const innerScrollers: HTMLElement[] = []
  for (let el: HTMLElement | null = anchor; el !== null && el !== outerScroller; el = el.parentElement) {
    if (el === root) continue
    if (el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) {
      const style = getComputedStyle(el)
      if (/auto|scroll/u.test(style.overflowY) || /auto|scroll/u.test(style.overflowX)) {
        innerScrollers.push(el)
      }
    }
  }
  for (const inner of innerScrollers) {
    const rect = firstVisibleRect(range)
    if (rect !== null) scrollScrollportToRect(inner, rect, 0, 0)
  }

  const rect = firstVisibleRect(range)
  if (rect === null) return
  const composer = outerScroller.querySelector<HTMLElement>('[data-composer-seat]')
  const outerBox = outerScroller.getBoundingClientRect()
  const composerOverlap = composer === null
    ? 0
    : Math.max(0, outerBox.bottom - composer.getBoundingClientRect().top)
  scrollScrollportToRect(outerScroller, rect, barHeight, composerOverlap)
}

interface Props {
  readonly columnRef: RefObject<HTMLDivElement | null>
}

export function WodeChatFindBar({ columnRef }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [matchCount, setMatchCount] = useState(0)
  const [activeIndex, setActiveIndex] = useState(-1)

  const slotRef = useRef<HTMLDivElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const mainOwnedRef = useRef(true)
  const rangesRef = useRef<Range[]>([])
  const allHighlightRef = useRef<Highlight | null>(null)
  const activeHighlightRef = useRef<Highlight | null>(null)
  const activeIndexRef = useRef(-1)
  const activeAnchorRef = useRef<{ flowKey: string | null; indexInRow: number } | null>(null)

  const clearHighlights = useCallback(() => {
    if (!supportsCustomHighlights()) return
    if (allHighlightRef.current !== null && CSS.highlights.get(HIGHLIGHT_ALL) === allHighlightRef.current) {
      CSS.highlights.delete(HIGHLIGHT_ALL)
    }
    if (activeHighlightRef.current !== null && CSS.highlights.get(HIGHLIGHT_ACTIVE) === activeHighlightRef.current) {
      CSS.highlights.delete(HIGHLIGHT_ACTIVE)
    }
    allHighlightRef.current = null
    activeHighlightRef.current = null
  }, [])

  const paintActiveHighlight = useCallback((ranges: readonly Range[], active: number) => {
    if (!supportsCustomHighlights()) return
    const current = active >= 0 && active < ranges.length ? ranges[active] : undefined
    if (current !== undefined) {
      const activeHighlight = new Highlight(current)
      activeHighlight.priority = 2
      activeHighlightRef.current = activeHighlight
      CSS.highlights.set(HIGHLIGHT_ACTIVE, activeHighlight)
    } else if (activeHighlightRef.current !== null && CSS.highlights.get(HIGHLIGHT_ACTIVE) === activeHighlightRef.current) {
      CSS.highlights.delete(HIGHLIGHT_ACTIVE)
      activeHighlightRef.current = null
    }
  }, [])

  const paintHighlights = useCallback((ranges: readonly Range[], active: number) => {
    if (!supportsCustomHighlights()) return
    if (ranges.length === 0) {
      clearHighlights()
      return
    }
    const all = new Highlight(...ranges)
    all.priority = 1
    allHighlightRef.current = all
    CSS.highlights.set(HIGHLIGHT_ALL, all)
    paintActiveHighlight(ranges, active)
  }, [clearHighlights, paintActiveHighlight])

  const recordActiveAnchor = useCallback((ranges: readonly Range[], index: number) => {
    const current = index >= 0 && index < ranges.length ? ranges[index] : undefined
    if (current === undefined) {
      activeAnchorRef.current = null
      return
    }
    const row = rangeAnchorElement(current)?.closest<HTMLElement>('[data-chat-flow-key]') ?? null
    const flowKey = row?.getAttribute('data-chat-flow-key') ?? null
    if (row === null || flowKey === null) {
      activeAnchorRef.current = { flowKey: null, indexInRow: index }
      return
    }
    let indexInRow = 0
    for (let i = 0; i < index; i++) {
      const candidate = ranges[i]
      if (candidate === undefined) continue
      const r = rangeAnchorElement(candidate)?.closest<HTMLElement>('[data-chat-flow-key]')
      if (r === row) indexInRow++
    }
    activeAnchorRef.current = { flowKey, indexInRow }
  }, [])

  const resolvePreservedIndex = useCallback((ranges: readonly Range[]): number => {
    if (ranges.length === 0) return -1
    const saved = activeAnchorRef.current
    if (saved?.flowKey != null) {
      let seen = 0
      for (let i = 0; i < ranges.length; i++) {
        const candidate = ranges[i]
        if (candidate === undefined) continue
        const key = rangeAnchorElement(candidate)?.closest<HTMLElement>('[data-chat-flow-key]')?.getAttribute('data-chat-flow-key')
        if (key === saved.flowKey) {
          if (seen === saved.indexInRow) return i
          seen++
        }
      }
    }
    return Math.min(Math.max(0, activeIndexRef.current), ranges.length - 1)
  }, [])

  const revealAndScroll = useCallback((index: number, currentQuery: string, currentCase: boolean, repaintAll: boolean) => {
    const root = columnRef.current
    if (root === null) return
    let ranges = rangesRef.current
    const target = ranges[index]
    if (target === undefined) return
    recordActiveAnchor(ranges, index)
    let nextIndex = index
    let rescan = false
    if (revealHiddenAncestors(target, root)) {
      ranges = findMatches(root, currentQuery, currentCase)
      rangesRef.current = ranges
      setMatchCount(ranges.length)
      nextIndex = resolvePreservedIndex(ranges)
      activeIndexRef.current = nextIndex
      setActiveIndex(nextIndex)
      recordActiveAnchor(ranges, nextIndex)
      rescan = true
    }
    const resolved = ranges[nextIndex]
    if (resolved === undefined) return
    if (repaintAll || rescan || allHighlightRef.current === null) paintHighlights(ranges, nextIndex)
    else paintActiveHighlight(ranges, nextIndex)
    const barHeight = (barRef.current?.offsetHeight ?? 32) + 8
    scrollRangeIntoView(resolved, root, barHeight)
  }, [columnRef, paintActiveHighlight, paintHighlights, recordActiveAnchor, resolvePreservedIndex])

  const executeSearch = useCallback((
    nextQuery: string,
    nextCase: boolean,
    mode: 'reset-first' | 'preserve',
  ) => {
    const root = columnRef.current
    if (root === null || nextQuery === '') {
      rangesRef.current = []
      activeAnchorRef.current = null
      activeIndexRef.current = -1
      setMatchCount(0)
      setActiveIndex(-1)
      clearHighlights()
      return
    }
    const ranges = findMatches(root, nextQuery, nextCase)
    rangesRef.current = ranges
    setMatchCount(ranges.length)
    if (ranges.length === 0) {
      activeAnchorRef.current = null
      activeIndexRef.current = -1
      setActiveIndex(-1)
      clearHighlights()
      return
    }
    const nextIndex = mode === 'preserve' ? resolvePreservedIndex(ranges) : 0
    activeIndexRef.current = nextIndex
    setActiveIndex(nextIndex)
    if (mode === 'reset-first') {
      revealAndScroll(nextIndex, nextQuery, nextCase, true)
    } else {
      recordActiveAnchor(ranges, nextIndex)
      paintHighlights(ranges, nextIndex)
    }
  }, [clearHighlights, columnRef, paintHighlights, recordActiveAnchor, resolvePreservedIndex, revealAndScroll])

  const stepMatch = useCallback((delta: 1 | -1) => {
    const total = rangesRef.current.length
    if (total === 0) return
    const current = activeIndexRef.current
    const next = ((current < 0 ? 0 : current) + delta + total) % total
    activeIndexRef.current = next
    setActiveIndex(next)
    revealAndScroll(next, query, matchCase, false)
  }, [matchCase, query, revealAndScroll])

  const closeBar = useCallback(() => {
    setOpen(false)
    rangesRef.current = []
    activeAnchorRef.current = null
    activeIndexRef.current = -1
    setMatchCount(0)
    setActiveIndex(-1)
    clearHighlights()
    const previous = previousFocusRef.current
    previousFocusRef.current = null
    if (previous !== null && previous.isConnected && !isBehindModal(previous)) {
      previous.focus({ preventScroll: true })
    }
  }, [clearHighlights])

  useEffect(() => clearHighlights, [clearHighlights])

  useEffect(() => {
    if (!open || query === '') return
    const root = columnRef.current
    if (root === null) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let frame: number | null = null
    let lastRunAt: number | null = null
    const run = (): void => {
      frame = requestAnimationFrame(() => {
        frame = null
        lastRunAt = performance.now()
        executeSearch(query, matchCase, 'preserve')
      })
    }
    const schedule = (): void => {
      if (frame !== null || timer !== null) return
      const elapsed = lastRunAt === null ? MUTATION_THROTTLE_MS : performance.now() - lastRunAt
      if (elapsed >= MUTATION_THROTTLE_MS) run()
      else {
        timer = setTimeout(() => {
          timer = null
          run()
        }, MUTATION_THROTTLE_MS - elapsed)
      }
    }
    const observer = new MutationObserver(schedule)
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'data-preview'],
    })
    return () => {
      observer.disconnect()
      if (timer !== null) clearTimeout(timer)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [columnRef, executeSearch, matchCase, open, query])

  useEffect(() => {
    if (!supportsCustomHighlights()) return
    const slot = slotRef.current
    if (slot === null) return
    if (slot.closest('[data-sidebar-chat]') !== null) return
    const doc = slot.ownerDocument
    const win = doc.defaultView
    if (win === null) return
    const composition = observeComposition(doc)

    const updateOwnership = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      const content = slot.closest('[data-conversation-content]')
      if (content !== null && content.contains(target)) {
        mainOwnedRef.current = true
      } else if (target !== doc.body && target !== doc.documentElement) {
        mainOwnedRef.current = false
      }
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || composition.guards(event) || event.getModifierState('AltGraph')) return
      if (!isPrimaryFindKey(event, isMacPlatform(doc))) return
      const content = slot.closest<HTMLElement>('[data-conversation-content]')
      if (content === null || content.closest('[inert]') !== null || isBehindModal(content)) return
      const active = doc.activeElement
      const target = event.target instanceof Element ? event.target : active
      if (target?.closest('.xterm, [data-sidebar-chat], [data-sidebar-right-session]') !== null) return
      const insideMain = (target !== null && content.contains(target))
        || ((active === null || active === doc.body || active === doc.documentElement) && mainOwnedRef.current)
      if (!insideMain) return

      event.preventDefault()
      if (!open) {
        previousFocusRef.current = active instanceof HTMLElement && content.contains(active) ? active : null
        flushSync(() => { setOpen(true) })
        if (query !== '') executeSearch(query, matchCase, 'reset-first')
      }
      inputRef.current?.focus({ preventScroll: true })
      inputRef.current?.select()
    }

    doc.addEventListener('pointerdown', updateOwnership, true)
    doc.addEventListener('focusin', updateOwnership, true)
    win.addEventListener('keydown', onKeyDown)
    return () => {
      composition.dispose()
      doc.removeEventListener('pointerdown', updateOwnership, true)
      doc.removeEventListener('focusin', updateOwnership, true)
      win.removeEventListener('keydown', onKeyDown)
    }
  }, [executeSearch, matchCase, open, query])

  const onBarKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeBar()
      return
    }
    if (event.target === inputRef.current && event.key === 'Enter' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      stepMatch(event.shiftKey ? -1 : 1)
    }
  }

  return (
    <div ref={slotRef} className={css.slot} hidden={!open || undefined} data-wode-chat-find="">
      {open && (
        <div ref={barRef} className={css.bar} role="search" aria-label="Find in session" onKeyDown={onBarKeyDown}>
          <IconSearchOutlineRegular size={14} className={css.searchIcon} />
          <input
            ref={inputRef}
            type="text"
            className={css.input}
            placeholder="Find in session"
            aria-label="Find in session"
            value={query}
            onChange={(event) => {
              const next = event.currentTarget.value
              setQuery(next)
              executeSearch(next, matchCase, 'reset-first')
            }}
          />
          {query !== '' && (
            <span className={matchCount === 0 ? `${css.count} ${css.countEmpty}` : css.count} aria-live="polite">
              {matchCount === 0 ? '0 / 0' : `${activeIndex + 1} / ${matchCount}`}
            </span>
          )}
          <button
            type="button"
            className={css.button}
            title="Match case"
            aria-label="Match case"
            aria-pressed={matchCase}
            onClick={() => {
              const next = !matchCase
              setMatchCase(next)
              executeSearch(query, next, 'reset-first')
              inputRef.current?.focus({ preventScroll: true })
            }}
          >
            Aa
          </button>
          <span className={css.divider} aria-hidden="true" />
          <button
            type="button"
            className={css.button}
            title="Previous match (Shift+Enter)"
            aria-label="Previous match"
            disabled={matchCount === 0}
            onClick={() => { stepMatch(-1) }}
          >
            <IconChevronUpOutlineRegular size={14} />
          </button>
          <button
            type="button"
            className={css.button}
            title="Next match (Enter)"
            aria-label="Next match"
            disabled={matchCount === 0}
            onClick={() => { stepMatch(1) }}
          >
            <IconChevronDownOutlineRegular size={14} />
          </button>
          <button
            type="button"
            className={css.button}
            title="Close (Esc)"
            aria-label="Close find bar"
            onClick={closeBar}
          >
            <IconCloseOutlineRegular size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
