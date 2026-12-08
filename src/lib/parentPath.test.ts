import { describe, expect, it } from 'vitest'
import { parentPath } from './parentPath'

describe('parentPath', () => {
  it('goes one screen up', () => {
    expect(parentPath('/outreach/clients/7/campaigns/9')).toBe('/outreach/clients/7/campaigns')
    expect(parentPath('/outreach/clients/7/leads')).toBe('/outreach/clients/7')
    expect(parentPath('/outreach/clients/7')).toBe('/outreach')
    expect(parentPath('/outreach/dashboard')).toBe('/outreach')
    expect(parentPath('/companies/c1')).toBe('/companies')
    expect(parentPath('/knowledge/a/b/')).toBe('/knowledge/a')
    expect(parentPath('/companies')).toBe('/')
  })
})
