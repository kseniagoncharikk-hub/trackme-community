import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'

/** A mouse has to travel this far before a press on the header becomes a drag. */
const MOUSE_SLOP = 5
/** A finger holds the header this long; moving earlier scrolls the board. */
const HOLD_MS = 300
const TOUCH_SLOP = 8
/** Near an edge the board scrolls under the column. */
const EDGE = 56
const EDGE_SPEED = 14
const SETTLE_MS = 160

interface DragState {
  id: string
  from: number
  to: number
  /** How far the column is from its own place. */
  dx: number
  /** Width of a column with the gap after it. */
  step: number
  /** Released, sliding into its new place. */
  settling: boolean
}

export interface ColumnDrag {
  draggingId: string | null
  /** For the column's header. */
  start: (e: PointerEvent<HTMLElement>, id: string) => void
  styleOf: (index: number) => CSSProperties | undefined
}

/**
 * Dragging columns by their headers, with a mouse or a finger. The column follows the
 * pointer and the others make room; the order changes once it is released.
 */
export function useColumnDrag(
  scroller: RefObject<HTMLElement | null>,
  order: readonly string[],
  onDrop: (id: string, to: number) => Promise<void>,
): ColumnDrag {
  const [drag, setDrag] = useState<DragState | null>(null)
  const latest = useRef({ order, onDrop })
  useLayoutEffect(() => {
    latest.current = { order, onDrop }
  })
  const active = useRef(false)
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => {
    const el = scroller.current
    // Has to be there before the touch starts, or the browser goes on scrolling.
    const hold = (e: TouchEvent) => {
      if (active.current && e.cancelable) e.preventDefault()
    }
    el?.addEventListener('touchmove', hold, { passive: false })
    return () => {
      el?.removeEventListener('touchmove', hold)
      stop.current?.()
    }
  }, [scroller])

  const start = useCallback(
    (e: PointerEvent<HTMLElement>, id: string) => {
      const board = scroller.current
      const column = e.currentTarget.closest<HTMLElement>('section')
      if (!board || !column || !e.isPrimary || e.button !== 0 || stop.current) return
      if ((e.target as Element).closest('input, [data-no-drag]')) return

      const touch = e.pointerType !== 'mouse'
      const { pointerId, clientX: startX, clientY: startY } = e
      const startScroll = board.scrollLeft
      let x = startX
      let frame = 0
      let timer = 0
      let state: DragState | null = null

      const update = () => {
        if (!state) return
        const last = latest.current.order.length - 1
        const { from, step } = state
        const dx = Math.min(Math.max(x - startX + board.scrollLeft - startScroll, -from * step - 24), (last - from) * step + 24)
        const to = Math.min(Math.max(from + Math.round(dx / step), 0), last)
        if (dx === state.dx && to === state.to) return
        state = { ...state, dx, to }
        setDrag(state)
      }

      const tick = () => {
        const box = board.getBoundingClientRect()
        const by = x < box.left + EDGE ? -EDGE_SPEED : x > box.right - EDGE ? EDGE_SPEED : 0
        if (by) {
          board.scrollLeft += by
          update()
        }
        frame = requestAnimationFrame(tick)
      }

      const begin = () => {
        const from = latest.current.order.indexOf(id)
        if (from < 0) return finish()
        const gap = parseFloat(getComputedStyle(board).columnGap) || 0
        state = { id, from, to: from, dx: 0, step: column.offsetWidth + gap, settling: false }
        active.current = true
        setDrag(state)
        frame = requestAnimationFrame(tick)
      }

      const move = (ev: globalThis.PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        x = ev.clientX
        if (!state) {
          const far = Math.hypot(x - startX, ev.clientY - startY)
          if (touch) {
            if (far > TOUCH_SLOP) finish()
            return
          }
          if (far < MOUSE_SLOP) return
          begin()
        }
        update()
      }

      const release = (ev: globalThis.PointerEvent) => {
        if (ev.pointerId !== pointerId) return
        const dropped = state
        finish()
        if (!dropped) return
        // The click that ends the drag would open the name for editing.
        const swallow = (click: MouseEvent) => {
          click.preventDefault()
          click.stopPropagation()
        }
        window.addEventListener('click', swallow, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0)

        setDrag({ ...dropped, dx: (dropped.to - dropped.from) * dropped.step, settling: true })
        setTimeout(() => {
          const saved = dropped.to === dropped.from ? Promise.resolve() : latest.current.onDrop(id, dropped.to)
          void saved.finally(() => setDrag((d) => (d?.settling ? null : d)))
        }, SETTLE_MS)
      }

      const cancel = () => {
        finish()
        setDrag(null)
      }
      const key = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape' && state) cancel()
      }
      const menu = (ev: Event) => {
        if (touch) ev.preventDefault()
      }

      const finish = () => {
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        active.current = false
        state = null
        stop.current = null
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', release)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', key)
        window.removeEventListener('contextmenu', menu)
      }

      stop.current = finish
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', release)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', key)
      window.addEventListener('contextmenu', menu)
      if (touch) timer = window.setTimeout(begin, HOLD_MS)
    },
    [scroller],
  )

  const styleOf = (index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    const { from, to, dx, step, settling } = drag
    if (index === from) {
      return {
        transform: `translateX(${dx}px)`,
        transition: settling ? `transform ${SETTLE_MS}ms ease-out` : undefined,
        position: 'relative',
        zIndex: 10,
      }
    }
    const shift = index > from && index <= to ? -step : index < from && index >= to ? step : 0
    return { transform: `translateX(${shift}px)`, transition: `transform ${SETTLE_MS}ms ease-out` }
  }

  return { draggingId: drag?.id ?? null, start, styleOf }
}
