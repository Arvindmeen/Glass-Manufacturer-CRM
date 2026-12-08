# Phase 2 test report — leads and import

Tested 2026-12-08 against the live Supabase project and the app (local preview).
Scope: brief section 2 (leads) — lead table per client with fixed fields, tags and custom fields,
no duplicate emails, CSV/JSON import with a report before importing, filters, bulk delete, export.

## 1. Lead table rules (live database)

Run as a signed-in editor of a throw-away client inside one transaction, rolled back afterwards
(0 test rows left).

| Check | Result |
|---|---|
| Lead with all fields, tags and custom fields is saved | ✅ |
| Same email again with different letter case (`Info@` / `info@…CH`) | ✅ blocked |
| Invalid email (`not-an-email`) | ✅ blocked |
| Empty company name (spaces only) | ✅ blocked |
| Custom fields that are not an object (`[1,2]`) | ✅ blocked |
| Several leads without email | ✅ allowed |
| Same email in another client | ✅ allowed (each client has its own list) |
| Editor adds a lead to a client they are not a member of | ✅ blocked |
| Search by a custom field (`custom.tender_title`) | ✅ found |
| Bulk delete by filter | ✅ only the matching leads removed |
| Client deleted → its leads are deleted too | ✅ 0 left |

## 2. Import parser (same code the app uses)

Messy German Excel export: BOM, `;` separator, Windows line breaks, German headers
(`Firma`, `Kanton`, `Webseite`, `E-Mail`, `Kontakt`, `Quelle`, `Notiz`), a `;` inside a quoted note,
a note spanning two lines, umlauts.

| Row | Expected | Result |
|---|---|---|
| `CHE123456780`, `be`, `www.glashuber.example`, `INFO@GlasHuber.example` | Saved as `CHE-123.456.780`, `BE`, `https://www.glashuber.example`, `info@glashuber.example` | ✅ |
| Same email again in the file | Reported as "duplicate in file", not imported | ✅ |
| No company name | Reported as invalid (row 3) | ✅ |
| `not-an-email` | Reported as invalid (row 4) | ✅ |
| Umlauts, two-line note, tags `a,b` | Kept correctly | ✅ |
| Example files `docs/examples/leads-example.csv` / `.json` | 3 importable, 0 invalid | ✅ |

**Fixed:** `node scripts/lead-research.mjs check file.csv --csv` wrote its cleaned copy over the input
CSV, so rejected rows were lost from the original file. A CSV input is now kept; the cleaned copy goes to
`file.import.csv` (JSON input still gives `file.csv`).

## 3. Lead screen (browser)

| Check | Result |
|---|---|
| Report before import: rows 6, new 3, duplicates in file 1, invalid 2 (with row numbers and reason), without email 1 | ✅ |
| Batch tag `test-batch-1` added to every imported lead | ✅ |
| Lead form shows every imported field, including custom fields | ✅ |
| Changing a lead's email to another lead's address (different case) | ✅ "Another lead of this client already has this email" |
| Import again with **Skip**: existing lead counted as "already exist, skipped" | ✅ |
| Import again with **Update**: address added, contact and tags kept, custom fields merged | ✅ |
| Filter "No email", search in custom field values, tag filter | ✅ |
| Bulk delete asks for confirmation; Cancel keeps everything; OK deletes only the filtered leads | ✅ |
| New lead without company / with `foo@bar` | ✅ "Required" / "Invalid email address", nothing saved |
| Export CSV uses the import format (round trip covered by a unit test) | ✅ |

## 4. Automated checks

TypeScript build, lint, 130 unit tests (14 files), production build: all pass.
