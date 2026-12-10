/** Any page can open the Ask chat, which lives in the layout. */
const OPEN = 'glasscrm:open-chat'
export const openChat = () => window.dispatchEvent(new Event(OPEN))
export function onOpenChat(fn: () => void) {
  window.addEventListener(OPEN, fn)
  return () => window.removeEventListener(OPEN, fn)
}
