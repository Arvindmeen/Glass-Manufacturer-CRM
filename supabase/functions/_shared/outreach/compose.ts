/**
 * Turns a rendered template into the email that is actually sent: HTML document, plain text,
 * sender/company footer, unsubscribe link, List-Unsubscribe one-click headers and (optional)
 * click-tracking links. Pure: the URLs are passed in by the caller.
 */
import type { OutreachClient, SendingDomain } from './types.ts'
import type { OutgoingEmail } from './provider.ts'
import { blocksToHtml, escapeHtml, type Rendered } from './template.ts'

export const UNSUBSCRIBE_LABEL = 'Abmelden / Unsubscribe'

/** Legal footer needs the sender's company and postal address (CH UWG Art. 3 / EU). */
export function footerProblems(client: OutreachClient): ('companyName' | 'companyAddress')[] {
  const out: ('companyName' | 'companyAddress')[] = []
  if (!client.companyName.trim()) out.push('companyName')
  if (!client.companyAddress.trim()) out.push('companyAddress')
  return out
}

const withProtocol = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`)

export function footerLines(client: OutreachClient): string[] {
  return [
    client.companyName.trim() || client.name.trim(),
    ...client.companyAddress.split(/\r?\n|,\s*/).map((l) => l.trim()).filter(Boolean),
    client.website.trim(),
  ].filter(Boolean)
}

export interface ComposeInput {
  rendered: Rendered
  client: OutreachClient
  domain: SendingDomain
  to: string
  messageId: string
  kind: 'test' | 'campaign'
  /** Page in the app where the recipient confirms (footer link). */
  unsubscribeUrl: string
  /** Endpoint for RFC 8058 one-click POST (List-Unsubscribe header). */
  oneClickUrl: string
  /** Tracking URL per link index (same order as rendered.links); omit for no tracking. */
  clickUrls?: string[]
  subjectPrefix?: string
  /** Unique reply address (reply tracking); default: the domain's Reply-To. */
  replyTo?: string
}

export function composeEmail(i: ComposeInput): OutgoingEmail {
  const { rendered, client, domain } = i
  const track = i.clickUrls
  const body = blocksToHtml(rendered.blocks, (url, n) => (track?.[n] && /^https?:/i.test(url) ? track[n] : url))

  const lines = footerLines(client)
  const website = client.website.trim()
  const footerHtml = lines
    .map((l) => (l === website ? `<a href="${escapeHtml(withProtocol(website))}" style="color:#666">${escapeHtml(l)}</a>` : escapeHtml(l)))
    .join('<br>')

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(rendered.subject)}</title></head>
<body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">
${body}
<hr style="border:none;border-top:1px solid #dddddd;margin:28px 0 12px">
<p style="font-size:12px;line-height:1.4;color:#666666;margin:0 0 8px">${footerHtml}</p>
<p style="font-size:12px;color:#666666;margin:0"><a href="${escapeHtml(i.unsubscribeUrl)}" style="color:#666666">${UNSUBSCRIBE_LABEL}</a></p>
</body></html>`

  const text = `${rendered.text}\n\n-- \n${lines.join('\n')}\n\n${UNSUBSCRIBE_LABEL}: ${i.unsubscribeUrl}\n`

  return {
    from: { name: domain.fromName, email: domain.fromEmail },
    to: i.to,
    replyTo: i.replyTo || domain.replyTo.trim() || undefined,
    subject: `${i.subjectPrefix ?? ''}${rendered.subject}`,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${i.oneClickUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
    tags: { message_id: i.messageId, client_id: client.id, kind: i.kind },
    idempotencyKey: i.messageId,
  }
}
