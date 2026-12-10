import type { TKey } from '../i18n'
import { uid } from '../store/db'
import type { KnowledgeEntry } from '../types'

/** Knowledge base sections and a blank entry (shared by the knowledge page and its form). */
export const SECTIONS = ['installation', 'products', 'troubleshooting', 'sales'] as const
export const sectionLabel = (s: string): TKey =>
  (SECTIONS as readonly string[]).includes(s) ? (`kb.${s}` as TKey) : 'kb.all'

export const blankKnowledge = (): KnowledgeEntry => ({
  id: uid(),
  section: 'installation',
  title: '',
  product: '',
  summary: '',
  steps: [],
  tags: [],
  createdAt: new Date().toISOString(),
})
