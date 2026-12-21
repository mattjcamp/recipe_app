-- =============================================================================
-- Recipe App — a recipe can sit in several categories; categories are a
-- family-managed list that can be pinned to the top.
--
--   recipes.categories  text[]  the recipe's categories, in the order picked.
--                                recipes.category is kept as the first one so
--                                older copies of the app (and the shared recipe
--                                page) still read something sensible.
--   recipe_categories           one row per category name in a family, with
--                                `pinned` (pinned categories list first).
--
-- A trigger keeps the two columns in step whichever one a client writes, makes
-- names match the family's existing spelling ("dessert" -> "Dessert"), drops
-- duplicates, and adds any new name to recipe_categories.
--
-- Safe to run more than once. Apply after schema.sql.
-- =============================================================================

-- ---- the family's category list ---------------------------------------------
create table if not exists recipe_categories (
  id         uuid primary key default gen_random_uuid(),
  family_id  uuid not null references families(id) on delete cascade,
  name       text not null check (btrim(name) <> ''),
  pinned     boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists recipe_categories_family_name_idx
  on recipe_categories (family_id, lower(name));

alter table recipe_categories enable row level security;
drop policy if exists recipe_categories_all on recipe_categories;
create policy recipe_categories_all on recipe_categories
  for all using (is_family_member(family_id))
  with check (is_family_member(family_id));

-- ---- recipes.categories ------------------------------------------------------
alter table recipes add column if not exists categories text[] not null default '{}';
create index if not exists recipes_categories_idx on recipes using gin (categories);

-- ---- keep category / categories in step --------------------------------------
create or replace function public.recipes_sync_categories()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  cleaned text[] := '{}';
  c text;
  canon text;
begin
  -- An older client that only knows `category` changed it: treat that as the
  -- whole list.
  if tg_op = 'UPDATE'
     and new.category is distinct from old.category
     and new.categories is not distinct from old.categories then
    new.categories := case when nullif(btrim(new.category), '') is null
                           then '{}' else array[new.category] end;
  elsif tg_op = 'INSERT' and coalesce(cardinality(new.categories), 0) = 0
        and nullif(btrim(new.category), '') is not null then
    new.categories := array[new.category];
  end if;

  -- Trim, use the family's existing spelling, drop blanks and duplicates.
  foreach c in array coalesce(new.categories, '{}') loop
    c := btrim(c);
    continue when c = '';
    select rc.name into canon
      from recipe_categories rc
     where rc.family_id = new.family_id and lower(rc.name) = lower(c);
    c := coalesce(canon, c);
    if not exists (select 1 from unnest(cleaned) x where lower(x) = lower(c)) then
      cleaned := cleaned || c;
    end if;
  end loop;

  new.categories := cleaned;
  new.category := cleaned[1];

  insert into recipe_categories (family_id, name)
  select new.family_id, x from unnest(cleaned) x
  on conflict (family_id, lower(name)) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_recipes_sync_categories on recipes;
create trigger trg_recipes_sync_categories
  before insert or update of category, categories on recipes
  for each row execute function recipes_sync_categories();

-- ---- backfill: each recipe's old single category becomes its list ---------
-- Goes through the trigger above, so spellings are matched ("Main" / " main ")
-- and every name lands in recipe_categories.
update recipes
   set categories = array[category]
 where categories = '{}' and nullif(btrim(category), '') is not null;

-- ---- removing a category takes it off every recipe ---------------------------
-- Runs with the caller's rights, so RLS limits it to their own family.
create or replace function public.delete_recipe_category(p_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  cat recipe_categories;
begin
  select * into cat from recipe_categories where id = p_id;
  if not found then return; end if;

  update recipes r
     set categories = array(select x from unnest(r.categories) x
                             where lower(x) <> lower(cat.name))
   where r.family_id = cat.family_id
     and exists (select 1 from unnest(r.categories) x where lower(x) = lower(cat.name));

  delete from recipe_categories where id = p_id;
end;
$$;

grant execute on function public.delete_recipe_category(uuid) to authenticated;
