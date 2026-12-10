/**
 * Keeps the CRM data sent with an AI request within a fixed size, so a growing CRM never makes
 * requests fail (model context, server request limit) or slow and expensive.
 */

/** Characters per section of CRM data (~8k tokens): far more than a small team's CRM needs. */
export const SECTION_BUDGET = 30_000

export interface Line {
  text: string
  /** Always included (e.g. the records the question names), even beyond the budget. */
  keep?: boolean
}

/**
 * The lines in their original order: every `keep` line, then the others while they fit in
 * `budget` characters. Leaves a note with how many were left out, so the model knows the list is partial.
 */
export function fitLines(lines: (string | Line)[], budget = SECTION_BUDGET): string[] {
  const items = lines.map((l) => (typeof l === 'string' ? { text: l } : l))
  let used = items.reduce((n, l) => n + (l.keep ? l.text.length + 1 : 0), 0)
  let left = 0
  const out: string[] = []
  for (const l of items) {
    if (l.keep) out.push(l.text)
    else if (used + l.text.length + 1 <= budget) {
      out.push(l.text)
      used += l.text.length + 1
    } else left++
  }
  if (left) out.push(`(${left} more not shown)`)
  return out
}
