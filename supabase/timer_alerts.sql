-- =============================================================================
-- Recipe App — timer alerts on a locked phone (web push)
--
-- A phone pauses web apps once it's locked, so a cooking timer can't ring by
-- itself. Instead the app saves "alert this device at this time" here, and the
-- server sends the notification:
--
--   app ── set_timer_alert() ──> timer_alerts
--   pg_cron, every 5 s ── send_due_timer_alerts() ──> Edge Function timer-alerts
--   Edge Function ──> Apple / Google / Mozilla push service ──> phone
--
-- A row lasts only as long as its timer: it is deleted when the alert is sent
-- or the timer is paused or cancelled. Both tables are closed to the app, which
-- goes through the functions below.
--
-- Safe to run more than once. Setup, in this order:
--   1. deploy supabase/functions/timer-alerts with JWT verification off (it
--      checks its own key, push_config.function_key)
--   2. run this file
--   3. point it at your project; the function then makes its signing keys:
--        update push_config set function_url =
--          'https://YOUR_PROJECT_REF.supabase.co/functions/v1/timer-alerts';
--        select call_timer_alerts_function();
-- =============================================================================

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- One row of server settings. vapid_* is the key pair that identifies this app
-- to the push services. Replacing it cuts off every device that has alerts on.
create table if not exists push_config (
  id            boolean primary key default true check (id),
  function_url  text,
  function_key  text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  vapid_public  text,
  vapid_private text
);
insert into push_config default values on conflict do nothing;

create table if not exists timer_alerts (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null references auth.users(id) on delete cascade,
  -- Where to send it. Only real push services: the server posts to this address.
  endpoint text not null check (
    length(endpoint) < 2000 and endpoint ~
    '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'
  ),
  p256dh   text not null check (length(p256dh) < 200),
  auth     text not null check (length(auth) < 100),
  timer    text not null check (length(timer) < 100),
  title    text not null check (length(title) < 300),
  body     text not null check (length(body) < 600),
  url      text not null check (length(url) < 1000), -- opened by tapping it
  fire_at  timestamptz not null,
  unique (endpoint, timer)
);
create index if not exists timer_alerts_fire_at_idx on timer_alerts (fire_at);
create index if not exists timer_alerts_user_id_idx on timer_alerts (user_id);

alter table push_config  enable row level security;
alter table timer_alerts enable row level security;
revoke all on push_config, timer_alerts from public, anon, authenticated;

-- ---- called by the app ------------------------------------------------------

create or replace function public.push_public_key()
returns text
language sql stable security definer set search_path = public
as $$ select vapid_public from push_config $$;

-- Takes the time left rather than a clock time, so a phone whose clock is off
-- still gets its alert on time. The 2 extra seconds let an app that is open
-- cancel the alert as its own alarm starts, instead of doing both.
create or replace function public.set_timer_alert(
  p_timer text, p_ms_left bigint,
  p_endpoint text, p_p256dh text, p_auth text,
  p_title text, p_body text, p_url text
)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_ms_left is null or p_ms_left < 0 or p_ms_left > 172800000 then
    raise exception 'Timer is out of range';
  end if;
  if (select count(*) from timer_alerts where user_id = auth.uid()) >= 50 then
    raise exception 'Too many timers';
  end if;
  insert into timer_alerts
    (user_id, endpoint, p256dh, auth, timer, title, body, url, fire_at)
  values
    (auth.uid(), p_endpoint, p_p256dh, p_auth, p_timer, p_title, p_body, p_url,
     now() + (p_ms_left + 2000) * interval '1 millisecond')
  on conflict (endpoint, timer) do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    title = excluded.title, body = excluded.body, url = excluded.url,
    fire_at = excluded.fire_at;
end;
$$;

create or replace function public.cancel_timer_alert(p_timer text, p_endpoint text)
returns void
language sql security definer set search_path = public
as $$
  delete from timer_alerts
   where timer = p_timer and endpoint = p_endpoint and user_id = auth.uid();
$$;

revoke execute on function public.push_public_key() from public, anon;
revoke execute on function public.set_timer_alert(text, bigint, text, text, text, text, text, text) from public, anon;
revoke execute on function public.cancel_timer_alert(text, text) from public, anon;
grant execute on function public.push_public_key() to authenticated;
grant execute on function public.set_timer_alert(text, bigint, text, text, text, text, text, text) to authenticated;
grant execute on function public.cancel_timer_alert(text, text) to authenticated;

-- ---- called by the server ---------------------------------------------------

create or replace function public.call_timer_alerts_function()
returns void
language sql set search_path = public
as $$
  select net.http_post(
    url := function_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json', 'x-function-key', function_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000)
  from push_config where function_url is not null;
$$;

-- Runs every 5 seconds; wakes the Edge Function only when a timer is about to
-- end. It's woken a little early and waits out the last seconds itself, so
-- alerts aren't up to 5 seconds late.
create or replace function public.send_due_timer_alerts()
returns void
language plpgsql set search_path = public
as $$
begin
  -- Couldn't be sent for 10 minutes: too late to help anyone's dinner.
  delete from timer_alerts where fire_at < now() - interval '10 minutes';
  if exists (select 1 from timer_alerts where fire_at < now() + interval '6 seconds') then
    perform call_timer_alerts_function();
  end if;
end;
$$;

revoke execute on function public.call_timer_alerts_function() from public, anon, authenticated;
revoke execute on function public.send_due_timer_alerts() from public, anon, authenticated;

select cron.schedule('timer-alerts', '5 seconds', 'select public.send_due_timer_alerts()');
-- pg_cron logs every run and never clears the log.
select cron.schedule('timer-alerts-log-cleanup', '17 7 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);

-- Make PostgREST pick up the new functions straight away.
notify pgrst, 'reload schema';
