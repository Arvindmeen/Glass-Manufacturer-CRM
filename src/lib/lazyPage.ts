import { lazy, type ComponentType } from 'react'

const RELOADED = 'glasscrm:chunk-reloaded'

/**
 * A screen loaded on demand, with two extras:
 * - `preload()` fetches its code in the background, so opening it later shows it at once;
 * - after a new deploy an open tab asks for file names that no longer exist: the page then reloads once
 *   (to the same address) instead of showing an error.
 */
export function lazyPage<M extends Record<string, unknown>, K extends keyof M>(load: () => Promise<M>, name: K) {
  let pending: Promise<M> | null = null
  const fetchOnce = () => {
    pending ??= load().catch((err: unknown) => {
      pending = null
      throw err
    })
    return pending
  }
  const Page = lazy(async () => {
    try {
      const m = await fetchOnce()
      sessionStorage.removeItem(RELOADED)
      return { default: m[name] as ComponentType }
    } catch (err) {
      if (!sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, '1')
        location.reload()
        return new Promise<never>(() => {}) // keep the fallback until the reload happens
      }
      throw err
    }
  })
  return Object.assign(Page, { preload: () => void fetchOnce().catch(() => undefined) })
}

/** Fetch screens' code when the browser is idle (after the first screen is shown). */
export function preloadWhenIdle(pages: { preload: () => void }[], delayMs = 1500) {
  const run = () => pages.forEach((p) => p.preload())
  setTimeout(() => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 3000 })
    else run()
  }, delayMs)
}
