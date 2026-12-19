-- =============================================================================
-- Recipe App — when each person last used the app (shown on Family → Members)
--
-- profiles.last_seen_at is set by the app (at most hourly) while someone uses
-- it. Seeded from Supabase's last sign-in time so existing members show a date.
-- Safe to run more than once.
-- =============================================================================
alter table profiles add column if not exists last_seen_at timestamptz;

update profiles p set last_seen_at = u.last_sign_in_at
  from auth.users u
 where u.id = p.user_id and p.last_seen_at is null and u.last_sign_in_at is not null;

-- -----------------------------------------------------------------------------
-- family_last_seen(family) — "Last used" for every member of a family.
--
-- profiles.last_seen_at alone misses people whose phone is still running an
-- older cached copy of the app, or whose browser blocks the hourly write. The
-- auth session's own refresh time moves whenever the app is open (the token is
-- refreshed about hourly), whatever version of the app they're on, so take the
-- latest of the three. Only members of that family can call it.
-- -----------------------------------------------------------------------------
create or replace function public.family_last_seen(p_family_id uuid)
returns table (user_id uuid, last_seen_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select m.user_id,
         greatest(
           p.last_seen_at,
           u.last_sign_in_at,
           (select max(s.updated_at) from auth.sessions s where s.user_id = m.user_id)
         )
    from family_members m
    left join profiles p   on p.user_id = m.user_id
    left join auth.users u on u.id = m.user_id
   where m.family_id = p_family_id
     and is_family_member(p_family_id);
$$;

revoke all on function public.family_last_seen(uuid) from public, anon;
grant execute on function public.family_last_seen(uuid) to authenticated;
