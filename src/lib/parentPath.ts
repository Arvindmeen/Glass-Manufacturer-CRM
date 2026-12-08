/**
 * The screen one level up, for the back button when there is no earlier page in this tab
 * (a link opened directly, or a refreshed page): `/outreach/clients/7/leads` → `/outreach/clients/7`,
 * `/outreach/clients/7` → `/outreach`, `/companies/c1` → `/companies`.
 */
export function parentPath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean)
  parts.pop()
  // `/outreach/clients` is no screen of its own: the client list is `/outreach`
  if (parts.length === 2 && parts[0] === 'outreach' && parts[1] === 'clients') parts.pop()
  return '/' + parts.join('/')
}
