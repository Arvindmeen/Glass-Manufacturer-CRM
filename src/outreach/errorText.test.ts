import { describe, expect, it } from 'vitest'
import { translate } from '../i18n'
import { errorDetail, errorText } from './errorText'

const de = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('de', k, v)
const en = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)

describe('errorText', () => {
  it('translates known errors into the selected language', () => {
    expect(errorText(de, new Error('Invalid login credentials'))).toBe('E-Mail oder Passwort ist falsch.')
    expect(errorText(en, new TypeError('Failed to fetch'))).toContain('No connection')
    expect(errorText(de, { message: 'new row violates row-level security policy', code: '42501' })).toBe('Dafür hast du keine Berechtigung.')
    expect(errorText(de, { message: 'campaign is not a draft' })).toContain('Kampagne')
  })
  it('never shows [object Object] and keeps unknown details for support', () => {
    const s = errorText(de, { message: 'weird thing', code: 'X1' })
    expect(s).toContain('Etwas ist schiefgelaufen')
    expect(s).toContain('weird thing X1')
    expect(errorDetail(de, 'raw')).toBe('raw')
  })
})
