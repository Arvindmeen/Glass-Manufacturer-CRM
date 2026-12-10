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

describe('German is complete', () => {
  // Words German uses as they are (Swiss business usage), and texts without words.
  const SAME_OK = new Set(['Simap Bot', 'Demo', 'Name', 'Website', 'Person', 'Status', 'Outreach', 'Leads', 'Lead', 'UID', 'Tags', 'Import', 'Text', 'Dashboard', 'Link', 'Spam', 'Team', 'Supabase · {email}'])
  const vars = (s: string) => [...s.matchAll(/(?<!\{)\{(\w+)\}(?!\})/g)].map((m) => m[1]).sort().join(',')

  it('has no English text left in the German list', () => {
    const untranslated = (Object.keys(en) as (keyof typeof en)[]).filter((k) => en[k] === de[k] && /[a-z]{3}/i.test(en[k].replace(/\{\w+\}/g, '')) && !SAME_OK.has(en[k]))
    expect(untranslated).toEqual([])
  })

  it('uses the same {placeholders} in both languages', () => {
    const differ = (Object.keys(en) as (keyof typeof en)[]).filter((k) => vars(en[k]) !== vars(de[k]))
    expect(differ).toEqual([])
  })
})
