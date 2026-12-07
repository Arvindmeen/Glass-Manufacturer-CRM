# Lead import schema (CSV / JSON)

Used by the Outreach → Leads → Import screen and produced by the Claude Code research
workflow (`/lead-research`, see `.claude/commands/lead-research.md`). A file in this format imports without
manual edits; `node scripts/lead-research.mjs check <file>` verifies it with the app's own parser.

## Columns

| Column | Required | Example | Notes |
|---|---|---|---|
| `company_name` | yes | `Muster Bau AG` | |
| `uid` | no | `CHE-123.456.789` | Swiss company UID; any spacing/dots are normalised |
| `legal_form` | no | `AG` | |
| `address` | no | `Bahnhofstrasse 1, 3011 Bern` | one line |
| `canton` | no | `BE` | two-letter code, upper-cased on import |
| `purpose` | no | `Planung und Ausführung von Bauarbeiten` | Zweck from the register |
| `website` | no | `https://musterbau.ch` | `https://` added if missing |
| `email` | no* | `info@musterbau.ch` | *needed for sending; invalid addresses reject the row |
| `contact_name` | no | `Anna Muster` | |
| `source` | no | `zefix`, `simap`, `research` | |
| `research_note` | no | `Won simap tender for school renovation 2026` | short |
| `tags` | no | `bau;bern` | separated by `;` or `,` (JSON: array) |
| `custom.<key>` | no | `custom.tender_title` | any number; becomes `{{lead.custom.<key>}}` in templates |

German header names are accepted too (`firma`, `rechtsform`, `adresse`, `kanton`, `zweck`,
`kontakt`, `quelle`, `notiz`). Header case and spaces do not matter.

## CSV

- UTF-8 (a BOM is fine), first row is the header.
- Separator `,` or `;` (detected automatically), fields with separators/newlines in `"…"`.
- Custom fields: one column per key (`custom.tender_title`) or one `custom` column holding a JSON object.

```csv
company_name,uid,legal_form,address,canton,purpose,website,email,contact_name,source,research_note,custom.tender_title,custom.tender_date,custom.awarding_authority
Muster Bau AG,CHE-123.456.789,AG,"Bahnhofstrasse 1, 3011 Bern",BE,Bauarbeiten aller Art,https://musterbau.ch,info@musterbau.ch,Anna Muster,simap,Won school renovation tender,Sanierung Schulhaus Kirchenfeld,2026-10-14,Stadt Bern
```

## JSON

An array of objects, or `{ "leads": [ … ] }`. `custom` is an object, `tags` an array.

```json
[
  {
    "company_name": "Muster Bau AG",
    "uid": "CHE-123.456.789",
    "legal_form": "AG",
    "address": "Bahnhofstrasse 1, 3011 Bern",
    "canton": "BE",
    "purpose": "Bauarbeiten aller Art",
    "website": "https://musterbau.ch",
    "email": "info@musterbau.ch",
    "contact_name": "Anna Muster",
    "source": "simap",
    "research_note": "Won school renovation tender",
    "tags": ["bau"],
    "custom": { "tender_title": "Sanierung Schulhaus Kirchenfeld", "tender_date": "2026-10-14", "awarding_authority": "Stadt Bern" }
  }
]
```

## Dedup rules

- Per client, one lead per email address (case-insensitive).
- Leads without email are matched by UID instead; without both they are always added.
- Duplicates inside the file: the first row wins, later ones are reported.
- Duplicates of existing leads: **skip** (default) or **update** — update fills in the
  imported non-empty values and merges `custom` and `tags`.

## Example files

[examples/leads-example.csv](examples/leads-example.csv) · [examples/leads-example.json](examples/leads-example.json)
