/**
 * Template engine for outreach emails. Syntax (docs/TEMPLATES.md):
 *
 *   {{company.name}}                      required: empty → the lead is skipped and flagged
 *   {{contact.name|Damen und Herren}}     fallback text when empty
 *   {{lead.custom.tender_title|}}         optional, may stay empty
 *   [Book a demo]({{product.link.booking}}) links; bare https:// URLs are linked too
 *   - item                                bullet list line
 *
 * Pure functions: the same code renders the preview now and the real emails later.
 */
import type { Lead, OutreachClient, Product, SendingDomain } from './types.ts'
import { customKey } from './keys.ts'

/* ---------- placeholders ---------- */

export interface Placeholder {
  raw: string
  path: string
  /** null = required. */
  fallback: string | null
}

const PH_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*(?:\|([^}]*))?\}\}/g

/**
 * Leftover braces after the valid placeholders are taken out of the template text: {{contact-name}},
 * {{company.name}, {{company name}} … They would be sent literally, so they count as unknown
 * (returned as written, braces included). Only template text is checked, never lead values.
 */
export function brokenPlaceholders(text: string): string[] {
  return [...text.replace(PH_RE, '').matchAll(/\{\{[^{}\n]{0,60}\}{0,2}|\}\}/g)].map((m) => m[0].trim())
}

export function parsePlaceholders(text: string): Placeholder[] {
  return [...text.matchAll(PH_RE)].map(([raw, path = '', fallback]) => ({ raw, path, fallback: fallback === undefined ? null : fallback.trim() }))
}

/** Fixed paths (palette order). lead.custom.* and product.link.* are open-ended. */
export const PLACEHOLDER_PATHS = [
  'company.name',
  'company.legal_form',
  'company.address',
  'company.canton',
  'company.purpose',
  'company.website',
  'company.email',
  'company.uid',
  'contact.name',
  'lead.email',
  'lead.source',
  'lead.research_note',
  'product.name',
  'product.description',
  'product.features',
  'product.links',
  'product.url',
  'client.name',
  'client.company',
  'client.address',
  'client.website',
  'sender.name',
  'sender.email',
] as const

export const isKnownPath = (path: string) =>
  (PLACEHOLDER_PATHS as readonly string[]).includes(path) || /^lead\.custom\.[a-z0-9_]+$/.test(path) || /^product\.link\.[a-z0-9_]+$/.test(path)

/* ---------- context ---------- */

export interface RenderInput {
  lead?: Lead | null
  product?: Product | null
  client?: OutreachClient | null
  domain?: SendingDomain | null
}

export type Context = Record<string, string>

export function buildContext({ lead, product, client, domain }: RenderInput): Context {
  const c: Context = {}
  if (lead) {
    Object.assign(c, {
      'company.name': lead.companyName,
      'company.legal_form': lead.legalForm,
      'company.address': lead.address,
      'company.canton': lead.canton,
      'company.purpose': lead.purpose,
      'company.website': lead.website,
      'company.email': lead.email,
      'company.uid': lead.uid,
      'contact.name': lead.contactName,
      'lead.email': lead.email,
      'lead.source': lead.source,
      'lead.research_note': lead.researchNote,
    })
    for (const [k, v] of Object.entries(lead.custom)) c[`lead.custom.${k}`] = v
  }
  if (product) {
    const links = product.links.filter((l) => l.url.trim())
    Object.assign(c, {
      'product.name': product.name,
      'product.description': product.description,
      'product.features': product.features.filter((f) => f.trim()).map((f) => `- ${f.trim()}`).join('\n'),
      // Built by us as link markup (labels escaped), so it is inserted without protect().
      'product.links': links.map((l) => `- [${protect(l.label.trim() || l.url)}](${l.url.trim()})`).join('\n'),
      'product.url': links[0]?.url ?? '',
    })
    for (const l of links) {
      const k = customKey(l.label)
      if (k && !(`product.link.${k}` in c)) c[`product.link.${k}`] = l.url
    }
  }
  if (client) {
    Object.assign(c, {
      'client.name': client.name,
      'client.company': client.companyName || client.name,
      'client.address': client.companyAddress,
      'client.website': client.website,
    })
  }
  if (domain) {
    Object.assign(c, { 'sender.name': domain.fromName, 'sender.email': domain.fromEmail })
  }
  return c
}

/* ---------- rendering ---------- */

export interface Rendered {
  subject: string
  text: string
  html: string
  /** Same content as html, as data (for React previews without innerHTML). */
  blocks: Block[]
  /** Required placeholders that were empty for this lead: the lead must be skipped. */
  missing: string[]
  /** Placeholders the engine does not know (typos). */
  unknown: string[]
  links: { url: string; label: string }[]
}

/** Values must never create links or markup of their own: brackets are escaped for the link parser. */
const protect = (v: string) => v.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
const unprotect = (v: string) => v.replace(/\\([\\[\]])/g, '$1')

const MARKUP_PATHS = new Set(['product.links'])

function substitute(text: string, ctx: Context, missing: Set<string>, unknown: Set<string>) {
  return text.replace(PH_RE, (_raw, path: string, fb: string | undefined) => {
    if (!isKnownPath(path)) {
      unknown.add(path)
      return ''
    }
    const value = (ctx[path] ?? '').trim()
    if (value) return MARKUP_PATHS.has(path) ? value : protect(value)
    if (fb !== undefined) return protect(fb.trim())
    missing.add(path)
    return ''
  })
}

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const LINK_RE = /(?<!\\)\[((?:\\.|[^\]\\])*)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g
const URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g

export type Inline = { text: string } | { url: string; label: string }
export type Block = { type: 'p'; lines: Inline[][] } | { type: 'ul'; items: Inline[][] }

/** One line → text and link parts (template links and bare URLs). */
function inlineParts(line: string, links: Rendered['links']): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of line.matchAll(LINK_RE)) {
    out.push(...bareUrls(line.slice(last, m.index), links))
    const [, rawLabel = '', url = ''] = m
    const label = unprotect(rawLabel) || url
    links.push({ url, label })
    out.push({ url, label })
    last = m.index! + m[0].length
  }
  out.push(...bareUrls(line.slice(last), links))
  return out.filter((p) => !('text' in p) || p.text !== '')
}

function bareUrls(segment: string, links: Rendered['links']): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of segment.matchAll(URL_RE)) {
    out.push({ text: unprotect(segment.slice(last, m.index)) })
    links.push({ url: m[0], label: m[0] })
    out.push({ url: m[0], label: m[0] })
    last = m.index! + m[0].length
  }
  out.push({ text: unprotect(segment.slice(last)) })
  return out
}

const BULLET_RE = /^\s*[-•*]\s+/

/** Body → paragraphs (blank line) with line breaks, and bullet lists ("- " lines). */
function toBlocks(body: string, links: Rendered['links']): Block[] {
  const blocks: Block[] = []
  for (const chunk of body.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    let list: Inline[][] = []
    let para: Inline[][] = []
    const flushList = () => {
      if (list.length) blocks.push({ type: 'ul', items: list })
      list = []
    }
    const flushPara = () => {
      if (para.length) blocks.push({ type: 'p', lines: para })
      para = []
    }
    for (const line of chunk.split('\n')) {
      if (!line.trim()) continue
      if (BULLET_RE.test(line)) {
        flushPara()
        list.push(inlineParts(line.replace(BULLET_RE, ''), links))
      } else {
        flushList()
        para.push(inlineParts(line, links))
      }
    }
    flushList()
    flushPara()
  }
  return blocks
}

/** Maps a link (by its index in Rendered.links) to the href written into the HTML, e.g. a click-tracking URL. */
export type HrefFor = (url: string, index: number) => string

export function blocksToHtml(blocks: Block[], hrefFor: HrefFor = (url) => url) {
  let n = 0
  const inlineHtml = (parts: Inline[]) =>
    parts.map((p) => ('text' in p ? escapeHtml(p.text) : `<a href="${escapeHtml(hrefFor(p.url, n++))}">${escapeHtml(p.label)}</a>`)).join('')
  return blocks
    .map((b) => (b.type === 'p' ? `<p>${b.lines.map(inlineHtml).join('<br>')}</p>` : `<ul>${b.items.map((i) => `<li>${inlineHtml(i)}</li>`).join('')}</ul>`))
    .join('\n')
}

function toText(body: string) {
  return unprotect(
    body
      .replace(/\r\n?/g, '\n')
      .replace(LINK_RE, (_m, label: string, url: string) => (label && unprotect(label) !== url ? `${label} (${url})` : url))
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
}

export function renderTemplate(tpl: { subject: string; body: string }, ctx: Context): Rendered {
  const missing = new Set<string>()
  const unknown = new Set<string>([...brokenPlaceholders(tpl.subject), ...brokenPlaceholders(tpl.body)])
  const subjectRaw = substitute(tpl.subject, ctx, missing, unknown)
  // "- {{product.features}}" would give "- - feature": the list values bring their own dash.
  const bodyRaw = substitute(tpl.body, ctx, missing, unknown).replace(/^(\s*)[-•*]\s+(?=[-•*]\s)/gm, '$1')
  const links: Rendered['links'] = []
  const blocks = toBlocks(bodyRaw, links)
  return {
    // Subjects are one line, without link syntax.
    subject: unprotect(subjectRaw.replace(LINK_RE, '$1')).replace(/\s+/g, ' ').trim(),
    text: toText(bodyRaw),
    html: blocksToHtml(blocks),
    blocks,
    missing: [...missing],
    unknown: [...unknown],
    links,
  }
}

/* ---------- template checks ---------- */

export interface TemplateCheck {
  unknown: string[]
  /** Placeholders without fallback: a lead with an empty value is skipped. */
  required: string[]
  emptySubject: boolean
  emptyBody: boolean
}

export function checkTemplate(tpl: { subject: string; body: string }): TemplateCheck {
  const all = [...parsePlaceholders(tpl.subject), ...parsePlaceholders(tpl.body)]
  return {
    unknown: [...new Set([...all.filter((p) => !isKnownPath(p.path)).map((p) => p.path), ...brokenPlaceholders(tpl.subject), ...brokenPlaceholders(tpl.body)])],
    required: [...new Set(all.filter((p) => p.fallback === null && isKnownPath(p.path)).map((p) => p.path))],
    emptySubject: !tpl.subject.trim(),
    emptyBody: !tpl.body.trim(),
  }
}

/** For each lead: which required placeholders are empty. Leads with an empty list can be sent. */
export function leadsMissing(tpl: { subject: string; body: string }, leads: Lead[], base: Omit<RenderInput, 'lead'>) {
  const baseCtx = buildContext(base)
  return leads.map((lead) => ({ lead, missing: renderTemplate(tpl, { ...baseCtx, ...buildContext({ lead }) }).missing }))
}
