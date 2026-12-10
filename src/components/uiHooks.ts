import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

/* Non-visual helpers shared by the UI components (kept apart from ui.tsx so it exports only components). */

/** Length of the sheet open/close animation (matches the CSS). */
export const SHEET_MS = 240
export const isPhone = () => window.matchMedia('(max-width: 699px)').matches

/**
 * Animated close for anything rendered in a <Sheet>: call `close()` instead of `onClose()`,
 * pass `closing` to the Sheet; `onClose` runs once the exit animation has finished.
 */
export function useClosing(onClose: () => void) {
  const [closing, setClosing] = useState(false)
  const done = useRef(onClose)
  useEffect(() => {
    done.current = onClose
  })
  const close = useCallback(() => {
    setClosing((was) => {
      if (!was)
        window.setTimeout(() => {
          done.current()
          setClosing(false) // components that stay mounted (pickers) can open again
        }, SHEET_MS)
      return true
    })
  }, [])
  return [closing, close] as const
}

/* ---------- toast ---------- */
let toastMsg: string | null = null
const toastListeners = new Set<() => void>()
let toastTimer: number | undefined

export const toastMessage = () => toastMsg
export function subscribeToast(l: () => void) {
  toastListeners.add(l)
  return () => {
    toastListeners.delete(l)
  }
}

export function toast(msg: string) {
  toastMsg = msg
  toastListeners.forEach((l) => l())
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastMsg = null
    toastListeners.forEach((l) => l())
  }, 2400)
}

export function useDebounced<T>(value: T, ms = 150) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(id)
  }, [value, ms])
  return v
}

/** List search kept in the URL (?q=), so the assistant can open a list with a search applied. */
export function useSearchQuery() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const setQ = (v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (v) next.set('q', v)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  return [q, setQ] as const
}
