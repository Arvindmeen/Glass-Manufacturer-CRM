/**
 * Team members of a client (Supabase mode only). Listing goes through client_members_list
 * (members only), role changes and removals through RLS (owners; anyone may leave), and adding
 * through the members edge function (sign-up is closed).
 */
import { callFunction } from './functions'
import { getSupabase } from './supabase'

export type MemberRole = 'owner' | 'editor' | 'viewer'
export type Member = { userId: string; email: string; role: MemberRole; isMe: boolean }

export async function listMembers(clientId: string): Promise<Member[]> {
  const sb = await getSupabase()
  const { data, error } = await sb.rpc('client_members_list', { cid: clientId })
  if (error) throw error
  return ((data ?? []) as { user_id: string; email: string; role: MemberRole; is_me: boolean }[]).map((r) => ({
    userId: r.user_id,
    email: r.email,
    role: r.role,
    isMe: r.is_me,
  }))
}

/** RLS skips rows the user may not change without an error: count them to tell. */
async function changed(p: PromiseLike<{ error: unknown; count: number | null }>) {
  const { error, count } = await p
  if (error) throw error
  if (count === 0) throw new Error('permission denied')
}

export async function setMemberRole(clientId: string, userId: string, role: MemberRole) {
  const sb = await getSupabase()
  await changed(sb.from('client_members').update({ role }, { count: 'exact' }).eq('client_id', clientId).eq('user_id', userId))
}

export async function removeMember(clientId: string, userId: string) {
  const sb = await getSupabase()
  await changed(sb.from('client_members').delete({ count: 'exact' }).eq('client_id', clientId).eq('user_id', userId))
}

export const addMember = (p: { clientId: string; email: string; role: MemberRole }) =>
  callFunction<{ ok: true; status: 'added' | 'invited' | 'link'; link?: string | null }>('members', p)
