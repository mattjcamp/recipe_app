-- =============================================================================
-- Recipe App — read-only recipe feed for the fitness app
--
--   recipe_meals(p_key)  every recipe with saved nutrition in the key's family,
--                        as { meal, protein, calories } for one serving.
--
-- The caller is the fitness app's Google Apps Script, which has no login here.
-- It sends a long random key instead. A key belongs to one family and can only
-- be used for this list: no other recipe content, and no writes.
--
-- Only a hash of each key is stored, in recipe_feed_keys. That table has no
-- policies, so app users can't read it; manage keys in the SQL editor.
--
-- Make a key (shown once, so copy it straight to the fitness app's script
-- properties as RECIPE_FEED_KEY):
--
--   with k as (
--     select encode(extensions.gen_random_bytes(24), 'hex') as key
--   ), saved as (
--     insert into recipe_feed_keys (family_id, label, key_hash)
--     select f.id, 'Fitness app', sha256(convert_to(k.key, 'UTF8'))
--     from families f, k
--     where f.id = 'YOUR-FAMILY-ID'
--   )
--   select key from k;
--
-- Turn a key off:  delete from recipe_feed_keys where label = 'Fitness app';
--
-- Safe to run more than once. Apply after schema.sql and recipe_nutrition.sql.
-- =============================================================================

create table if not exists recipe_feed_keys (
  id         uuid primary key default gen_random_uuid(),
  family_id  uuid not null references families(id) on delete cascade,
  label      text not null,
  key_hash   bytea not null unique,
  created_at timestamptz not null default now()
);

alter table recipe_feed_keys enable row level security;
revoke all on recipe_feed_keys from anon, authenticated;

create or replace function public.recipe_meals(p_key text)
returns table (meal text, protein numeric, calories numeric)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_family uuid;
begin
  select k.family_id into v_family
  from recipe_feed_keys k
  where k.key_hash = sha256(convert_to(p_key, 'UTF8'));

  if v_family is null then
    raise exception 'Invalid recipe feed key' using errcode = '42501';
  end if;

  -- Same reading as readNutrition() in src/lib/recipeNutrition.ts: a missing or
  -- zero serving count means the totals are for one serving.
  return query
  select btrim(r.title),
         round(coalesce(n.protein, 0) / n.servings),
         round(n.calories / n.servings)
  from recipes r
  cross join lateral (
    select
      case when jsonb_typeof(r.nutrition->'total'->'calories') = 'number'
           then (r.nutrition->'total'->>'calories')::numeric end as calories,
      case when jsonb_typeof(r.nutrition->'total'->'protein_g') = 'number'
           then (r.nutrition->'total'->>'protein_g')::numeric end as protein,
      case when jsonb_typeof(r.nutrition->'servings') = 'number'
                and (r.nutrition->>'servings')::numeric > 0
           then (r.nutrition->>'servings')::numeric else 1 end as servings
  ) n
  where r.family_id = v_family
    and n.calories is not null
    and btrim(r.title) <> ''
  order by lower(btrim(r.title));
end;
$$;

revoke execute on function public.recipe_meals(text) from public;
grant  execute on function public.recipe_meals(text) to anon, authenticated;

-- Make PostgREST pick up the new function straight away.
notify pgrst, 'reload schema';
