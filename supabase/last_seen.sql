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
