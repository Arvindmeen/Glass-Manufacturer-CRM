# Phase 10 test report — lead research (`/lead-research`)

Tested 2026-12-08: a live run against the public register (LINDAS / Zefix), the web research step by hand for a
few companies, the `check` step and the import into the app (local test mode, nothing written to the live database).
Scope: register search (keywords, exclude, canton, legal form, limit, live status), research rules, import check,
CSV, import screen, no paid services.

## 1. Register search (live)

Criteria: keywords `glas, verglasung, glaserei`, exclude `glasfaser, optik`, canton BE, legal form AG + GmbH, limit 40.

| Check | Result |
|---|---|
| Answer from the free federal register, no key, ~40 s incl. live status of every company | ✅ |
| Only canton BE, only AG / GmbH (French "Sàrl" included as GmbH) | ✅ |
| No company with an excluded word | ✅ |
| UID, legal form, address, purpose, Zefix id filled; source `zefix <date>` | ✅ |
| Deleted / liquidated companies dropped by the live status check (3 of 40 in the first run) | ✅ |
| **Limit picks companies from the whole alphabet** | ❌ → **fixed** |

**Fix — companies spread over the alphabet:** 154 companies matched, but with a limit of 40 the list held only
names from A to E, because the register sorted by name before cutting. A client asking for 40 leads would never
have seen the rest. The search now picks companies spread over the whole alphabet (A … V in the same test), the
same criteria always give the same companies, and the file is still sorted by name. The result also says
`limitReached: true` when more companies match, so the user can raise the limit. (The command's help also said
"default 30" while the script uses 50; now consistent.)

The relevance pass (step 2 of the command) is still needed: the register match also brought e.g. a boutique,
a garden-furniture shop (owner named "Glaser") and a car-care firm, which Claude removes after reading the purpose.

## 2. Web research and check

| Check | Result |
|---|---|
| Company with a website: official site found, address matches the register, generic `info@` address taken from the company's own page, phone in `custom.phone`, page in `custom.source_url` | ✅ |
| Companies without a website: email left empty (nothing guessed), note says so | ✅ |
| `check` with a broken email: row named (`row 18: email`), exit code 1 | ✅ |
| After fixing: 40 importable, `invalid` empty, CSV written; `research/` not tracked by git | ✅ |

## 3. Import in the app (local test mode)

| Check | Result |
|---|---|
| Import preview: 40 rows, 40 new, 0 invalid, 39 without email | ✅ |
| Imported with tag `glas-be`; custom fields (phone, source_url, zefix_id) and source shown in the list | ✅ |
| Same file again: 40 "already exist, skipped" (matched by UID when there is no email), 0 new | ✅ |
| Tag filter selects exactly this list | ✅ |

The test leads were deleted again and the research files removed.

## 4. Automated checks

TypeScript build, lint, 139 unit tests (15 files, incl. query building with the new order, register row → import
schema, researched file imports with no rejected rows), production build, secret scan: all pass.
