import { describe, expect, it } from 'vitest'
import { translate } from '.'
import { de } from './de'
import { en } from './en'

describe('translate', () => {
  it('uses the singular text for exactly one', () => {
    expect(translate('en', 'out.leadCount', { n: 1 })).toBe(en['out.leadCount_one'].replace('{n}', '1'))
    expect(translate('en', 'out.leadCount', { n: 2 })).toBe(en['out.leadCount'].replace('{n}', '2'))
    expect(translate('en', 'out.leadCount', { n: 0 })).toBe(en['out.leadCount'].replace('{n}', '0'))
    expect(translate('de', 'out.leadCount', { n: 1 })).toBe(de['out.leadCount_one'].replace('{n}', '1'))
  })
  it('has every singular next to its plural, in both languages', () => {
    for (const k of Object.keys(en).filter((k) => k.endsWith('_one'))) {
      expect(en).toHaveProperty(k.slice(0, -4))
      expect(de).toHaveProperty(k)
    }
  })
})
