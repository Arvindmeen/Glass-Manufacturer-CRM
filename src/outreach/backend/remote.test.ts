import { describe, expect, it } from 'vitest'
import { clientFromRow, toRow } from './remote'

describe('remote mapping', () => {
  it('maps camelCase fields to snake_case columns', () => {
    expect(toRow({ clientId: 'c1', companyName: 'A', maxPerRecipientDomainPerDay: null, uid: 'x' })).toEqual({
      client_id: 'c1', company_name: 'A', max_per_recipient_domain_per_day: null, uid: 'x',
    })
  })
  it('normalises client rows from Postgres (time, numeric as string)', () => {
    const c = clientFromRow({ id: '1', name: 'A', send_start: '08:00:00', send_end: '17:30:00', bounce_pause_rate: '0.0500', complaint_pause_rate: '0.0030', send_days: [1, 2], unknown_col: 1 })
    expect(c).toMatchObject({ sendStart: '08:00', sendEnd: '17:30', bouncePauseRate: 0.05, complaintPauseRate: 0.003, sendDays: [1, 2] })
    expect('unknownCol' in c).toBe(false)
  })
})
