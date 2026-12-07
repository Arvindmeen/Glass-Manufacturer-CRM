import { describe, expect, it } from 'vitest'
import { byVariant, linkStats, pct, perDay, rate, totals, type StatClick, type StatMessage } from './stats'

const L = [{ url: 'https://a.ch/demo', label: 'Demo' }, { url: 'https://a.ch/price', label: 'Preise' }]
const m = (id: string, status: string, templateId = 'A', openedAt: string | null = null): StatMessage => ({ id, campaignId: 'c1', templateId, status, openedAt, links: L })

const messages = [
  m('1', 'delivered', 'A', '2026-12-07T10:00:00Z'),
  { ...m('2', 'delivered', 'A'), repliedAt: '2026-12-07T12:00:00Z' },
  m('3', 'bounced', 'B'),
  m('4', 'complained', 'B', '2026-12-07T11:00:00Z'),
  m('5', 'sent', 'B'),
  m('6', 'failed', 'A'),
  m('7', 'simulated', 'A'),
]
const clicks: StatClick[] = [
  { messageId: '1', linkIndex: 0, url: 'https://a.ch/demo' },
  { messageId: '1', linkIndex: 0, url: 'https://a.ch/demo' },
  { messageId: '2', linkIndex: 0, url: 'https://a.ch/demo' },
  { messageId: '2', linkIndex: 1, url: 'https://a.ch/price' },
  { messageId: 'other', linkIndex: 0, url: 'https://a.ch/demo' },
]

describe('dashboard stats', () => {
  it('counts totals and rates over handed-over emails', () => {
    const t = totals(messages, clicks, new Set(['2']))
    expect(t).toEqual({ sent: 5, simulated: 1, failed: 1, delivered: 3, bounced: 1, complained: 1, unsubscribed: 1, opened: 2, replied: 1, clicked: 2, clicks: 4 })
    expect(pct(rate(t.bounced, t))).toBe('20.0%')
    expect(pct(rate(1, { ...t, sent: 0 }))).toBe('—')
  })
  it('counts clicks per link, total and unique', () => {
    expect(linkStats(messages, clicks)).toEqual([
      { url: 'https://a.ch/demo', label: 'Demo', total: 3, unique: 2 },
      { url: 'https://a.ch/price', label: 'Preise', total: 1, unique: 1 },
    ])
  })
  it('splits by variant', () => {
    const v = byVariant(messages, clicks, new Set())
    expect(v.get('A')).toMatchObject({ sent: 2, delivered: 2, clicked: 2, failed: 1, simulated: 1 })
    expect(v.get('B')).toMatchObject({ sent: 3, bounced: 1, complained: 1, clicked: 0 })
  })
  it('groups per day', () => {
    expect(perDay([{ at: '2026-12-07T10:00:00Z' }, { at: '2026-12-07T12:00:00Z' }, { at: '2026-12-08T09:00:00Z' }, { at: null }], (iso) => iso.slice(0, 10))).toEqual([
      { day: '2026-12-07', n: 2 },
      { day: '2026-12-08', n: 1 },
    ])
  })
})
