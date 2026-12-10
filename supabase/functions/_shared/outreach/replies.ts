/**
 * Reply tracking (phase 9, Resend inbound). Every email gets its own Reply-To on the sending
 * subdomain: r-<message id hex>-<signature>@mail.client.ch. A reply to it names the exact email,
 * even when the subject was changed. Plus: auto-reply detection, a short snippet, the forward.
 */
import { escapeHtml } from './template.ts'
import type { OutgoingEmail } from './provider.ts'

const enc = new TextEncoder()
const SIG_HEX = 16 // 64 bits; the token only selects one of the client's own emails

async function sigHex(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`reply:${data}`)))
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, SIG_HEX)
}

/** r-<32 hex>-<16 hex>@host: 51 characters local part (limit 64), lower case only. */
export async function replyAddress(secret: string, messageId: string, host: string) {
  const hex = messageId.replace(/-/g, '').toLowerCase()
  return `r-${hex}-${await sigHex(secret, hex)}@${host.toLowerCase()}`
}

const ADDR_RE = /\br-([0-9a-f]{32})-([0-9a-f]{16})@([a-z0-9.-]+)/gi

/** The message id named by the first valid reply address in the list (To, Cc, Received-for). */
export async function findReplyToken(secret: string, addresses: string[]): Promise<{ messageId: string; host: string } | null> {
  for (const a of addresses) {
    for (const [, h = '', sig = '', host = ''] of a.toLowerCase().matchAll(ADDR_RE)) {
      const expected = await sigHex(secret, h)
      let diff = 0
      for (let i = 0; i < SIG_HEX; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
      if (diff !== 0) continue
      return { messageId: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, host }
    }
  }
  return null
}

/** "Name <a@b.ch>" or "a@b.ch" → parts. */
export function parseAddress(v: string): { name: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(v)
  if (m) return { name: (m[1] ?? '').trim(), email: (m[2] ?? '').trim().toLowerCase() }
  return { name: '', email: v.trim().toLowerCase() }
}

const AUTO_SUBJECT = [
  /out of (the )?office/i, /auto(matic|matische)?[- ]?(reply|response|antwort)/i, /\bautoreply\b/i, /abwesenheit/i, /\babwesend\b/i,
  /nicht im b(ü|ue)ro/i, /ferienabwesenheit/i, /r(é|e)ponse automatique/i, /absence/i, /risposta automatica/i, /fuori (sede|ufficio)/i,
  /\bvacation\b/i, /\bferien\b/i, /undeliverable|unzustellbar|delivery status notification|mail delivery (failed|subsystem)/i,
]

/** True for out-of-office notes, vacation replies and other machine answers (RFC 3834 headers first). */
export function isAutoReply(subject: string, headers: Record<string, string>): boolean {
  const h = (k: string) => (headers[k] ?? '').toLowerCase()
  if (h('auto-submitted') && h('auto-submitted') !== 'no') return true
  if (h('x-autoreply') || h('x-autorespond') || h('x-autoreply-from') || h('x-mail-autoreply')) return true
  if (/^(auto_reply|bulk|junk|list)$/.test(h('precedence').trim())) return true
  if (/\boof\b/.test(h('x-auto-response-suppress')) && AUTO_SUBJECT.some((r) => r.test(subject))) return true
  return AUTO_SUBJECT.some((r) => r.test(subject))
}

const QUOTE_START = [
  /^on .{3,200} wrote:\s*$/i, /^am .{3,200} schrieb .{0,200}:\s*$/i, /^le .{3,200} a (é|e)crit\s*:\s*$/i, /^il .{3,200} ha scritto:\s*$/i,
  /^-{2,}\s*(original message|ursprüngliche nachricht|message d'origine|messaggio originale)\s*-{2,}/i, /^(from|von|de|da):\s.+/i, /^_{5,}\s*$/,
]

/** The new text of a reply without the quoted original, collapsed, at most `max` characters. */
export function replySnippet(text: string, max = 500): string {
  const out: string[] = []
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const l = line.trim()
    if (QUOTE_START.some((r) => r.test(l))) break
    if (l.startsWith('>')) continue
    out.push(l)
  }
  const s = out.join(' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** Plain text from HTML when a reply has no text part. */
export const htmlToText = (html: string) =>
  html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

export interface ForwardInput {
  /** Verified sender on the client's sending domain. */
  from: { name: string; email: string }
  to: string
  /** Original sender: "Reply" in the mailbox answers the lead. */
  sender: { name: string; email: string }
  subject: string
  html: string | null
  text: string | null
  autoReply: boolean
  /** e.g. campaign name, company of the lead. */
  context: string
  receivedId: string
  original?: { filename: string; content: string }
}

/** The reply as a new email to the client's mailbox, with a short note on top. */
export function forwardEmail(f: ForwardInput): OutgoingEmail {
  const who = f.sender.name ? `${f.sender.name} <${f.sender.email}>` : f.sender.email
  const note = `Antwort von ${who}${f.context ? ` · ${f.context}` : ''}`
  const text = f.text ?? (f.html ? htmlToText(f.html) : '')
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#555;border-bottom:1px solid #ddd;padding:0 0 8px;margin:0 0 12px">${escapeHtml(note)}${f.autoReply ? ' · <b>automatische Antwort</b>' : ''}</div>${f.html ?? `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(text)}</pre>`}`
  return {
    from: { name: `${f.sender.name || f.sender.email} via ${f.from.name || 'Outreach'}`.slice(0, 120), email: f.from.email },
    to: f.to,
    replyTo: f.sender.name ? `"${f.sender.name.replace(/[\r\n"<>]/g, '')}" <${f.sender.email}>` : f.sender.email,
    subject: `${f.autoReply ? '[Auto] ' : ''}${f.subject || '(ohne Betreff)'}`,
    html,
    text: `${note}${f.autoReply ? ' · automatische Antwort' : ''}\n\n${text}`,
    headers: { 'Auto-Submitted': 'auto-generated' },
    tags: { kind: 'reply_forward' },
    idempotencyKey: `fwd-${f.receivedId}`,
    ...(f.original ? { attachments: [{ filename: f.original.filename, content: f.original.content, contentType: 'message/rfc822' }] } : {}),
  }
}
