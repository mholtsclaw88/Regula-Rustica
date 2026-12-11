-- Disclosure is limited to a signed-in, eligible recipient. The token/hash,
-- recipient address, and Homestead identifier are never returned.
create function public.preview_invitation(invitation_token text)
returns table (status text, homestead_name text, role public.member_role)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor uuid := private.require_user();
  actor_email text;
  invitation public.invitations%rowtype;
begin
  if exists (select 1 from public.homestead_members member where member.user_id = actor and member.status = 'active') then
    return query select 'already_member'::text, null::text, null::public.member_role;
    return;
  end if;
  select lower(recipient.email) into actor_email from auth.users recipient where recipient.id = actor;
  if actor_email is null or invitation_token is null or length(invitation_token) not between 1 and 1024 then
    return query select 'unavailable'::text, null::text, null::public.member_role;
    return;
  end if;
  select stored.* into invitation from public.invitations stored
    where stored.token_hash = encode(extensions.digest(invitation_token, 'sha256'), 'hex');
  if not found or invitation.email_normalized is distinct from actor_email then
    return query select 'unavailable'::text, null::text, null::public.member_role;
  elsif invitation.accepted_at is not null then
    return query select 'used'::text, null::text, null::public.member_role;
  elsif invitation.revoked_at is not null then
    return query select 'revoked'::text, null::text, null::public.member_role;
  elsif invitation.expires_at <= now() then
    return query select 'expired'::text, null::text, null::public.member_role;
  else
    return query select 'ready'::text, homestead.name, invitation.role
      from public.homesteads homestead where homestead.id = invitation.homestead_id;
  end if;
end
$$;

revoke all on function public.preview_invitation(text) from public, anon;
grant execute on function public.preview_invitation(text) to authenticated;

-- Preserve acceptance transaction and authorization; NULL email cannot match a bound invitation.
create or replace function public.accept_invitation(invitation_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := private.require_user(); actor_email text; invitation public.invitations%rowtype;
begin
  select lower(email) into actor_email from auth.users where id = actor;
  if exists (select 1 from public.homestead_members where user_id = actor and status = 'active') then
    raise exception 'User already belongs to an active Homestead' using errcode = '23505';
  end if;
  select * into invitation from public.invitations
    where token_hash = encode(extensions.digest(invitation_token, 'sha256'), 'hex') for update;
  if not found or invitation.accepted_at is not null or invitation.revoked_at is not null
     or invitation.expires_at <= now() or invitation.email_normalized is distinct from actor_email then
    raise exception 'Invitation is invalid or expired' using errcode = '22023';
  end if;
  insert into public.homestead_members (homestead_id, user_id, role, status, joined_at, invited_by)
    values (invitation.homestead_id, actor, invitation.role, 'active', now(), invitation.invited_by);
  update public.invitations set accepted_at = now(), accepted_by = actor where id = invitation.id;
  insert into public.audit_entries (homestead_id, actor_user_id, action, table_name, row_id, after_data)
    values (invitation.homestead_id, actor, 'invitation_accept', 'invitations', invitation.id,
      jsonb_build_object('accepted_by', actor, 'role', invitation.role));
  return invitation.homestead_id;
end $$;

