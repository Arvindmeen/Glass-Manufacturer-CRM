import { describe, expect, it } from 'vitest'
import { fitLines } from './promptBudget'
import { formatDate } from './format'
import { dictionary } from './dictionary'

describe('fitLines (AI request size)', () => {
  it('keeps everything that fits, in order', () => {
    expect(fitLines(['a', 'b', 'c'], 100)).toEqual(['a', 'b', 'c'])
  })
  it('leaves out what does not fit and says how much', () => {
    const lines = Array.from({ length: 1000 }, (_, i) => `line ${i} ${'x'.repeat(40)}`)
    const out = fitLines(lines, 2000)
    expect(out.join('\n').length).toBeLessThan(2100)
    expect(out.at(-1)).toMatch(/^\(\d+ more not shown\)$/)
  })
  it('always keeps the records the question is about', () => {
    const lines = [...Array.from({ length: 500 }, (_, i) => `filler ${i} ${'x'.repeat(40)}`), { text: 'Schreinerei Huber AG', keep: true }]
    expect(fitLines(lines, 500)).toContain('Schreinerei Huber AG')
  })
})

describe('translation memory', () => {
  it('treats texts like "constructor" and "__proto__" as ordinary entries', () => {
    const d = dictionary(JSON.parse('{"__proto__":"x","toString":"y"}'))
    expect(d.constructor).toBeUndefined()
    expect(d.toString).toBe('y')
    expect(d['__proto__']).toBe('x')
    expect(Object.getPrototypeOf(d)).toBeNull()
  })
  it('ignores damaged memory', () => {
    expect(Object.keys(dictionary(null))).toEqual([])
    expect(Object.keys(dictionary([1, 2]))).toEqual([])
    expect(dictionary({ a: 'b', n: 5 })).toEqual(Object.assign(Object.create(null), { a: 'b' }))
  })
})

describe('formatDate', () => {
  it('shows a damaged date as typed instead of "Invalid Date"', () => {
    expect(formatDate('next tuesday', 'en')).toBe('next tuesday')
    expect(formatDate('', 'en')).toBe('')
    expect(formatDate('2026-12-10', 'en-GB')).toBe('10 Dec 2026')
  })
})

describe('plainText', () => {
  it('removes Markdown marks the chat cannot show', async () => {
    const { plainText } = await import('./plainText')
    expect(plainText('1. **Send offer**\n## Next\n* item `x`')).toBe('1. Send offer\nNext\n- item x')
  })
})
