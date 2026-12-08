# Full production test — whole website, all roles

Tested 2026-12-08 against the live database and the app (signed-in Supabase mode, local test mode, and the
production build). I worked as a real user would, with test data created for the run: three temporary clients,
leads, products, templates, campaigns, suppressions, and three extra test users (editor, viewer, outsider).
All test data and test users were deleted afterwards. **Only Helvetia Glass AG and its owner remain**, untouched.

Result: **11 problems found and fixed**, plus a faster app. Checks: type-check, lint, 143 unit tests
(4 new), production build and secret scan all pass.

## 1. Users and rights (live, 4 roles × 30 actions)

Owner, editor, viewer and a user from another company each tried 30 actions directly against the database
(read, create, edit, delete, save the API key, add members, start campaigns, move leads between clients …).

| Check | Result |
|---|---|
| Viewer: can read, every write refused | ✅ |
| Outsider: sees nothing of another company's data | ✅ |
| Nobody can read stored API keys or write sent-mail records | ✅ |
| Only the owner saves the API key or adds members | ✅ |
| A lead cannot be moved to another client; a campaign cannot be created already running | ✅ |
| Running / paused campaigns cannot be edited or deleted | ✅ |
| **The last owner could remove themself** (company left without anyone in charge) | ❌ → **fixed** |
| **A viewer's delete vanished on screen** but stayed in the database (no message) | ❌ → **fixed** |

**Fix — last owner:** the database now refuses removing or demoting the last owner of a client
(deleting the whole client still works).
**Fix — refused delete:** the database ignores a delete the user is not allowed to make without raising an
error. The app now checks that the row is really gone; if not, it shows "You can only view this client, so
the change was not saved." and the row comes back. Refused edits show the same clear message.

## 2. Outreach screens, button by button

| Screen | What I did | Result |
|---|---|---|
| Clients | create, edit, archive, wrong values in every field | ✅ — **website was not checked** → fixed |
| Sending domains | wrong domain, wrong email, other domain's address, limits | ✅ (domain cleaned to `mail.qa-neu.ch`) |
| API key | invalid key | ✅ "Save" stays off |
| Products | missing name, bad links, HTML in the name | ✅ shown as plain text |
| Templates | unknown and broken placeholders, preview, links | ✅ flagged, draft can still be saved |
| Leads | form, search, filters, tags, select all, delete | ✅ — **company UID and website not checked** → fixed |
| Import | messy CSV (missing columns, duplicates, bad emails, umlauts), update mode | ✅ every row classified right |
| Campaigns | builder, dry run, start, pause, resume, cancel, queue | ✅ — **two missing blockers** → fixed |
| Suppression list | paste from a mail program | ❌ → **fixed** |
| Dashboard / history | numbers, filters, singular texts | ✅ — **"1 leads", "1 emails"** → fixed |

Fixes:
- **Campaign blockers:** a real send could start with only unverified sending domains, or with a template
  that has an unknown placeholder (the email would have gone out with `{{…}}` in it). Both now block the
  start with a clear reason; dry runs stay possible.
- **Suppression paste:** `"Hans Muster" <hans@firma.ch>` was read as an invalid address. Names, quotes, `<…>`
  and `mailto:` are now removed, duplicates count once.
- **Singular texts:** 21 counters said "1 leads", "1 domains", "1 emails" … now "1 lead" etc., German too.
- **Checks added:** client and lead website (`acme.ch`, `https://…`), Swiss UID (`CHE-123.456.789`).

## 3. CRM pages

| Screen | Result |
|---|---|
| Companies: create, required fields, edit, delete, `<script>` as a name | ✅ shown as text — **ZIP and website not checked** → fixed |
| People, person page, call / SMS / email buttons | ✅ |
| Tasks: create, change status, delete | ✅ |
| Inbox: "Extract request" without an OpenAI key | ✅ clear message |
| Knowledge, Lead search, Settings (language switch) | ✅ |
| Speak / voice assistant without a key | ✅ clear message |
| Simap Bot | placeholder page (heading only) — by design, not built yet |

## 4. Other situations

| Check | Result |
|---|---|
| Phone width (375 px): 18 screens, nothing cut off or scrolling sideways | ✅ |
| German texts, including singular forms | ✅ |
| Broken links / unknown ids → clean redirect, no crash | ✅ |
| Wrong unsubscribe link → normal confirmation page | ✅ |
| Console errors on every screen | ✅ none |

## 5. Speed

| | Before | After |
|---|---|---|
| Main app file | 527 KB (165 KB zipped) | 327 KB (102 KB zipped) |
| Code downloaded on first open | 527 KB | 416 KB |
| Page ready (production build, local) | — | ~0.2–0.4 s |

Every screen except the start page (Companies) now loads its code only when opened, the voice assistant
when "Speak" is pressed, and the password gate only when it is switched on. The menu stays visible while a
screen loads, so nothing flickers. Outreach screens were already loaded this way.

## 6. Cleanup

Deleted: test clients `ZZ QA Client Q`, `ZZ QA Client R`, `ZZ QA Neu` (with their leads, domains, products,
templates, campaigns and suppressions) and the three test users. Remaining: Helvetia Glass AG, 1 member (owner),
0 leads, 0 suppressions.
