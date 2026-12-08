// Fails when anything that looks like an API key is in tracked files or in the build output.
// Runs before every build and (via .githooks/pre-commit) before every commit.
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const PATTERNS = [
  /sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/, // OpenAI
  /AIza[0-9A-Za-z_-]{35}/, // Google
  /OPENAI_API_KEY\s*[:=]\s*['"]?[^\s'"]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|github_pat_[A-Za-z0-9_]{40,}/, // GitHub
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, // Slack
  /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}\b/, // Resend
  /SERVICE_ROLE_KEY\s*[:=]\s*['"]?eyJ[A-Za-z0-9_-]{20,}/, // Supabase service role
]
const SKIP = /\.(pdf|png|jpe?g|gif|ico|woff2?)$/i

// Supabase keys are JWTs. The anon key may be in the app; a JWT whose payload says
// role "service_role" must never be, whatever variable it is in.
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g
function hasServiceRoleJwt(line) {
  for (const m of line.matchAll(JWT)) {
    try {
      if (/"role"\s*:\s*"service_role"/.test(Buffer.from(m[1], 'base64url').toString('utf8'))) return true
    } catch {
      /* not a JWT */
    }
  }
  return false
}

const staged = process.argv.includes('--staged')
const files = execSync(staged ? 'git diff --cached --name-only --diff-filter=ACM' : 'git ls-files', { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
if (!staged && existsSync('dist')) files.push(...walk('dist'))

const hits = []
for (const f of files) {
  if (SKIP.test(f) || !existsSync(f)) continue
  const text = readFileSync(f, 'utf8')
  text.split('\n').forEach((line, i) => {
    if (PATTERNS.some((re) => re.test(line)) || hasServiceRoleJwt(line)) hits.push(`${f}:${i + 1}`)
  })
}

if (hits.length) {
  console.error(`Possible secret found — remove it before committing:\n  ${hits.join('\n  ')}`)
  process.exit(1)
}
console.log(`check-secrets: ${files.length} files clean`)
