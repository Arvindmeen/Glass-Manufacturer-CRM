# Phase 3 test report — products and templates

Tested 2026-12-08 against the live Supabase project and the app (local preview).
Scope: brief section 2 (products, templates) — products with features and links, templates with
placeholders, fallbacks, skip on empty, tracked links, preview with a real lead, lead check, variants.
Test send is phase 5 and variant rotation is phase 6 (tested there).

## 1. Database rules (live, rolled back, 0 test rows left)

| Check | Result |
|---|---|
| Product with features and links saved | ✅ |
| Product or template with an empty name | ✅ blocked |
| Product links that are not a list | ✅ blocked |
| Template and its variant copy saved, linked to the product | ✅ |
| Editor sees no products of another client, cannot add templates to it | ✅ |
| Archived template drops out of the active list | ✅ |
| Product deleted → templates are kept (product link cleared) | ✅ |

## 2. Template engine (same code renders the preview and the real emails)

| Input | Expected | Result |
|---|---|---|
| `{{company.name}}`, `{{ company.name }}` | Filled | ✅ |
| `{{contact.name\|Damen und Herren}}` with empty / spaces-only contact | Fallback used | ✅ |
| `{{contact.name}}` with spaces-only contact | Lead skipped and flagged, no gap | ✅ |
| `{{lead.custom.tender_title\|}}` empty | Stays empty, lead still sent | ✅ |
| `{{Company.Name}}`, `{{company.nmae}}` | Unknown placeholder | ✅ |
| `{{contact-name}}`, `{{company.name}`, `{{company name}}`, `}` inside a fallback | Unknown placeholder | ❌ → **fixed** |
| Lead value containing `{{client.name}}` | Printed as text, not filled again | ✅ |
| Lead value containing `<b>` / `[click](…)` | Escaped, no HTML, no link markup | ✅ |
| Product link `javascript:alert(1)` | Never becomes a link | ✅ |

**Fix:** placeholders with a typo in their *form* (hyphen, missing brace, space inside, a `}` in the
fallback) were not recognised at all, so they were neither flagged nor filled and would have been
sent literally (e.g. "Gruss {{contact-name}}"). They are now reported as unknown placeholders: the
editor and template list show the error, and the send queue skips the lead instead of sending the
broken text. Braces inside lead data are still treated as plain text. Unit test added; the send
functions (`send-queue`, `send-test`, `resend-webhook`) are redeployed with the fix.

## 3. Screens (browser)

| Check | Result |
|---|---|
| Product form refuses a link that is not `https://…` ("Every link needs a full URL starting with https://") | ✅ |
| Product form shows the placeholder for each link (`{{product.link.demo_video}}`) | ✅ |
| Empty lines in features are dropped (3 features saved) | ✅ |
| Placeholder palette lists lead, product (including each product link) and sender fields | ✅ |
| Empty subject / text flagged | ✅ |
| Typo `{{contact-name}}` shown as "Unknown placeholders: {{contact-name}}" | ✅ (after fix) |
| "Required (lead skipped if empty)" lists every required placeholder | ✅ |
| Preview with a real lead: from, to, subject, fallback, feature list, linked "Demo ansehen", footer with company and address, unsubscribe note | ✅ |
| Preview warns "This lead would be skipped – empty: lead.custom.tender_title" | ✅ |
| Links listed as "tracked when sending" (template link + bare URL) | ✅ |
| Lead check: "0 of 1 leads ready · 1 would be skipped and flagged", with list | ✅ |
| "Duplicate as new variant" creates "Glas A (B)" with the same subject, text and product | ✅ |

## 4. Automated checks

TypeScript build, lint, 131 unit tests (14 files), production build, Deno type check of all edge
functions: all pass.
