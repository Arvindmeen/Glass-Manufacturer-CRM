#!/usr/bin/env node
/**
 * Helper for the /lead-research Claude Code command (.claude/commands/lead-research.md).
 * No API keys, no paid services: the Swiss commercial register comes from LINDAS (the federal
 * linked-data service, a copy of Zefix incl. the purpose text), the live status from the public
 * Zefix website backend. Web research per company is done by Claude Code itself.
 *
 *   node scripts/lead-research.mjs search --keywords glas,fenster [--exclude glasfaser] [--canton BE,SO]
 *        [--legal-form AG,GmbH] [--limit 50] [--no-status] --out research/glas-be.json
 *   node scripts/lead-research.mjs check research/glas-be.json [--csv]
 *
 * `search` writes candidates in the lead import schema (docs/LEAD_IMPORT_SCHEMA.md).
 * `check` runs a file through the app's own import parser (src/outreach/leadImport.ts) and,
 * with --csv, writes the CSV next to it (x.json → x.csv, x.csv → x.import.csv). Exit code 1 when a row would be rejected.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SPARQL = 'https://ld.admin.ch/query'
const ZEFIX_FIRM = 'https://www.zefix.admin.ch/ZefixREST/api/v1/firm'
const UA = 'GlassCRM-lead-research/1.0 (internal research script)'

/** eCH-0097 legal form codes used in the register. */
export const LEGAL_FORMS = {
  '0101': 'Einzelunternehmen', '0103': 'Kollektivgesellschaft', '0104': 'Kommanditgesellschaft', '0105': 'Kommanditaktiengesellschaft',
  '0106': 'AG', '0107': 'GmbH', '0108': 'Genossenschaft', '0109': 'Verein', '0110': 'Stiftung', '0111': 'Ausländische Niederlassung',
  '0113': 'Besondere Rechtsform', '0117': 'Institut des öffentlichen Rechts', '0151': 'Zweigniederlassung',
}
const FORM_ALIASES = { ag: '0106', sa: '0106', gmbh: '0107', sarl: '0107', 'sàrl': '0107', einzelunternehmen: '0101', eu: '0101', kollektivgesellschaft: '0103', kg: '0104', genossenschaft: '0108', verein: '0109', stiftung: '0110' }
export const CANTONS = ['AG', 'AI', 'AR', 'BE', 'BL', 'BS', 'FR', 'GE', 'GL', 'GR', 'JU', 'LU', 'NE', 'NW', 'OW', 'SG', 'SH', 'SO', 'SZ', 'TG', 'TI', 'UR', 'VD', 'VS', 'ZG', 'ZH']

const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean)
const lit = (s) => JSON.stringify(String(s)) // SPARQL string literal (JSON escaping is valid here)

export function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) out._.push(a)
    else if (a.startsWith('--no-')) out[a.slice(5)] = false
    else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i]
    else out[a.slice(2)] = true
  }
  return out
}

/**
 * Criteria → SPARQL. Keywords: any of them in the purpose (Zweck) or the name; excludes: none of them.
 * Ordered by a hash of the company IRI, not by name: a limit then picks companies spread over the
 * whole alphabet (not only A–C), and the same criteria always give the same companies.
 */
export function buildQuery({ keywords, exclude = [], cantons = [], legalForms = [], limit = 50 }) {
  if (!keywords.length) throw new Error('at least one keyword is needed (--keywords)')
  const bad = cantons.filter((c) => !CANTONS.includes(c))
  if (bad.length) throw new Error(`unknown canton: ${bad.join(', ')}`)
  const codes = legalForms.map((f) => FORM_ALIASES[f.toLowerCase()] ?? (LEGAL_FORMS[f] ? f : null))
  if (codes.includes(null)) throw new Error(`unknown legal form: ${legalForms.filter((_, i) => !codes[i]).join(', ')} (use e.g. AG, GmbH, Genossenschaft or an eCH-0097 code)`)
  const text = 'LCASE(CONCAT(?name, " ", ?zweck))'
  const any = keywords.map((k) => `CONTAINS(${text}, ${lit(k.toLowerCase())})`).join(' || ')
  const none = exclude.map((k) => `!CONTAINS(${text}, ${lit(k.toLowerCase())})`).join(' && ')
  return `PREFIX schema: <http://schema.org/>
PREFIX admin: <https://schema.ld.admin.ch/>
SELECT ?c ?name ?zweck ?uid ?form ?street ?zip ?town ?canton ?url WHERE {
  ?c a admin:ZefixOrganisation ; schema:legalName ?name ; schema:description ?zweck ; schema:additionalType ?formIri ; schema:address ?a .
  ?a schema:addressRegion ?canton .
  ${cantons.length ? `VALUES ?canton { ${cantons.map(lit).join(' ')} }` : ''}
  ${codes.length ? `VALUES ?formIri { ${codes.map((c) => `<https://ld.admin.ch/ech/97/legalforms/${c}>`).join(' ')} }` : ''}
  FILTER(${any})
  ${none ? `FILTER(${none})` : ''}
  BIND(STRAFTER(STR(?formIri), "legalforms/") AS ?form)
  OPTIONAL { ?a schema:streetAddress ?street }
  OPTIONAL { ?a schema:postalCode ?zip }
  OPTIONAL { ?a schema:addressLocality ?town }
  OPTIONAL { ?c schema:url ?url }
  OPTIONAL { ?c schema:identifier ?uid FILTER(CONTAINS(STR(?uid), "/UID/")) }
}
ORDER BY MD5(STR(?c))
LIMIT ${Math.max(1, Math.min(1000, Number(limit) || 50))}`
}

const fmtUid = (iri) => {
  const m = /CHE(\d{3})(\d{3})(\d{3})/.exec(String(iri ?? ''))
  return m ? `CHE-${m[1]}.${m[2]}.${m[3]}` : ''
}

/** One SPARQL result row → a lead in the import schema. */
export function toLead(b, today = new Date().toISOString().slice(0, 10)) {
  const v = (k) => b[k]?.value ?? ''
  const ehraid = /\/company\/(\d+)/.exec(v('c'))?.[1] ?? ''
  return {
    company_name: v('name'),
    uid: fmtUid(v('uid')),
    legal_form: LEGAL_FORMS[v('form')] ?? '',
    address: [v('street'), [v('zip'), v('town')].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    canton: v('canton'),
    purpose: v('zweck'),
    website: v('url'),
    email: '',
    contact_name: '',
    source: `zefix ${today}`,
    research_note: '',
    tags: [],
    custom: { zefix_id: ehraid },
  }
}

async function sparql(query, attempts = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(SPARQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json', 'User-Agent': UA },
        body: new URLSearchParams({ query }),
        signal: AbortSignal.timeout(90_000),
      })
      if (!res.ok) throw new Error(`register query failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
      return (await res.json()).results.bindings
    } catch (e) {
      if (i >= attempts) throw new Error(`register query failed after ${attempts} attempts: ${e.cause?.code ?? e.message}`)
      await sleep(2000 * i)
    }
  }
}

/** Live status from Zefix (EXISTIEREND / GELOESCHT / IN_LIQUIDATION …); '' when unknown. */
async function zefixStatus(ehraid) {
  try {
    const res = await fetch(`${ZEFIX_FIRM}/${ehraid}.json`, { headers: { Accept: 'application/json', 'User-Agent': UA } })
    if (!res.ok) return ''
    return String((await res.json()).status ?? '')
  } catch {
    return ''
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function search(args) {
  const crit = {
    keywords: list(args.keywords),
    exclude: list(args.exclude),
    cantons: list(args.canton).map((c) => c.toUpperCase()),
    legalForms: list(args['legal-form']),
    limit: args.limit ?? 50,
  }
  const rows = await sparql(buildQuery(crit))
  // one row per company (a company can have several identifiers)
  const seen = new Map()
  for (const b of rows) {
    const lead = toLead(b)
    const key = lead.custom.zefix_id || lead.company_name
    if (!seen.has(key) || (!seen.get(key).uid && lead.uid)) seen.set(key, lead)
  }
  let leads = [...seen.values()].sort((a, b) => a.company_name.localeCompare(b.company_name, 'de'))
  let dropped = 0
  if (args.status !== false) {
    const kept = []
    for (const l of leads) {
      const s = l.custom.zefix_id ? await zefixStatus(l.custom.zefix_id) : ''
      if (s && s !== 'EXISTIEREND') dropped++
      else kept.push(l)
      await sleep(250) // polite: at most 4 requests per second
    }
    leads = kept
  }
  const out = resolve(ROOT, String(args.out || `research/candidates-${Date.now()}.json`))
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, JSON.stringify(leads, null, 2) + '\n')
  // the limit cut the list: more companies match (raise --limit or narrow the criteria)
  const limitReached = rows.length >= Math.max(1, Math.min(1000, Number(crit.limit) || 50))
  console.log(JSON.stringify({ file: out, found: rows.length ? seen.size : 0, limitReached, kept: leads.length, droppedInactive: dropped, withWebsite: leads.filter((l) => l.website).length }))
}

async function check(args) {
  const file = args._[1]
  if (!file) throw new Error('usage: check <file.json|file.csv> [--csv]')
  const path = resolve(ROOT, file)
  const { parseLeadFile, planImport, leadsToCSV } = await import(new URL('../src/outreach/leadImport.ts', import.meta.url).href)
  const rows = parseLeadFile(readFileSync(path, 'utf8'), path)
  const plan = planImport(rows, [], 'skip')
  const report = {
    file: path,
    rows: plan.total,
    importable: plan.add.length,
    withEmail: plan.add.filter((l) => l.email).length,
    withoutEmail: plan.withoutEmail,
    duplicatesInFile: plan.duplicatesInFile,
    invalid: plan.invalid,
    missingNote: plan.add.filter((l) => !l.researchNote).map((l) => l.companyName),
    missingSource: plan.add.filter((l) => !l.source).map((l) => l.companyName),
  }
  if (args.csv) {
    const now = new Date().toISOString()
    // x.json → x.csv; a CSV input is never overwritten (rejected rows would be lost): x.csv → x.import.csv
    const csvPath = /\.csv$/i.test(path) ? path.replace(/\.csv$/i, '.import.csv') : path.replace(/\.json$/i, '') + '.csv'
    writeFileSync(csvPath, leadsToCSV(plan.add.map((f, i) => ({ ...f, id: String(i), clientId: '', createdAt: now, updatedAt: now }))))
    report.csv = csvPath
  }
  console.log(JSON.stringify(report, null, 2))
  if (plan.invalid.length) process.exitCode = 1
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const cmd = args._[0]
  const run = cmd === 'search' ? search : cmd === 'check' ? check : null
  if (!run) {
    console.error('usage: node scripts/lead-research.mjs search --keywords a,b [--exclude x] [--canton BE] [--legal-form AG,GmbH] [--limit 50] [--no-status] --out research/x.json\n       node scripts/lead-research.mjs check research/x.json [--csv]')
    process.exit(2)
  }
  run(args).catch((e) => {
    console.error(e.message)
    process.exit(1)
  })
}
