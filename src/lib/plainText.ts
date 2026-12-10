/** The chat shows text as typed: remove Markdown marks the model may still use (**bold**, # headings, `code`). */
export function plainText(s: string) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^(\s*)\* /gm, '$1- ')
}
