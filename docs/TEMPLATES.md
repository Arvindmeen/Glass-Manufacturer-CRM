# Email templates

Templates belong to a client. A campaign (phase 6) picks one or more of them; they are rotated
across leads as variants and the variant each lead got is stored for comparison.

## Placeholders

| Syntax | Meaning |
|---|---|
| `{{company.name}}` | **Required.** If empty for a lead, that lead is skipped and flagged — never sent with a gap. |
| `{{contact.name\|Damen und Herren}}` | Fallback text when the value is empty. |
| `{{lead.custom.tender_title\|}}` | Optional: may stay empty. |

Available paths:

- Lead: `company.name`, `company.legal_form`, `company.address`, `company.canton`, `company.purpose`,
  `company.website`, `company.email`, `company.uid`, `contact.name`, `lead.email`, `lead.source`,
  `lead.research_note`, `lead.custom.<key>` (any custom field from the import)
- Product: `product.name`, `product.description`, `product.features` (bullet list),
  `product.links` (linked bullet list), `product.url` (first link), `product.link.<label>`
  (link by its label, e.g. `product.link.demo_video` for "Demo video")
- Sender: `client.name`, `client.company`, `client.address`, `client.website`, `sender.name`, `sender.email`

Unknown placeholders (typos) are shown as errors in the editor.

## Text format

- Blank line → new paragraph; single line break is kept.
- Lines starting with `- ` become a bullet list.
- Links: `[Demo ansehen]({{product.link.demo_video}})` or a bare `https://…` URL. Every link is
  tracked once sending is connected (phase 5).
- Values from lead data are escaped: they can never inject HTML or links.

The unsubscribe link, `List-Unsubscribe` header and sender footer (company name and address from
the client settings) are added automatically when sending.

## Example

```
Subject: Ihr simap-Zuschlag: {{lead.custom.tender_title}}

Sehr geehrte {{contact.name|Damen und Herren}}

Sie haben den simap-Zuschlag «{{lead.custom.tender_title}}» erhalten – herzliche Gratulation!

Wir haben mit {{product.name}} ein System gebaut, das {{product.description|Ihnen Arbeit abnimmt}}:
{{product.features}}

[Demo ansehen]({{product.url}})

Freundliche Grüsse
{{sender.name|}}
{{client.company}}
```
