-- =============================================================================
-- Recipe App — catalog items and notes in meals and on the meal plan
--
-- A meal (and a day on the weekly plan) can hold three kinds of thing, in one
-- ordered list:
--   * a recipe            (recipe_id)
--   * an Item Catalog item (ingredient_id) — e.g. "Tortilla chips", bought
--                           as-is; it goes on the grocery list with the recipes
--   * a note              (note) — markdown text, e.g. "Thaw the chicken
--                           the night before"
-- Exactly one of them is set on each row.
--
-- Safe to run more than once. Apply after schema.sql. Also re-creates
-- merge_ingredients() (from catalog_links.sql) so merging two catalog items
-- moves their meal and plan rows too.
-- =============================================================================

-- ---- meals: meal_recipes holds every part of a meal --------------------------
alter table meal_recipes alter column recipe_id drop not null;
alter table meal_recipes
  add column if not exists ingredient_id uuid references ingredients(id) on delete cascade;
alter table meal_recipes add column if not exists note text;
alter table meal_recipes drop constraint if exists meal_recipes_target;
alter table meal_recipes add constraint meal_recipes_target
  check (num_nonnulls(recipe_id, ingredient_id, note) = 1);
create index if not exists meal_recipes_ingredient_id_idx on meal_recipes (ingredient_id);

-- ---- weekly plan -------------------------------------------------------------
alter table meal_plan_entries
  add column if not exists ingredient_id uuid references ingredients(id) on delete cascade;
alter table meal_plan_entries add column if not exists note text;
-- The original unnamed check only allowed a meal or a recipe.
alter table meal_plan_entries drop constraint if exists meal_plan_entries_check;
alter table meal_plan_entries drop constraint if exists meal_plan_entries_target;
alter table meal_plan_entries add constraint meal_plan_entries_target
  check (num_nonnulls(meal_id, recipe_id, ingredient_id, note) >= 1);
create index if not exists meal_plan_entries_ingredient_id_idx on meal_plan_entries (ingredient_id);

-- ---- merging catalog items keeps meals and the plan intact ------------------
-- Same as catalog_links.sql; without the two meal lines a merge would delete
-- the duplicate's meal and plan rows (on delete cascade).
create or replace function public.merge_ingredients(p_from uuid, p_into uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  f ingredients;
  t ingredients;
begin
  select * into f from ingredients where id = p_from;
  select * into t from ingredients where id = p_into;
  if f.id is null or t.id is null or f.id = t.id or f.family_id <> t.family_id then
    raise exception 'Those items can''t be merged';
  end if;
  if not is_family_member(t.family_id) then
    raise exception 'Not allowed';
  end if;

  update recipe_ingredients set ingredient_id = t.id where ingredient_id = f.id;
  update grocery_list_items set ingredient_id = t.id where ingredient_id = f.id;
  update pantry_items       set ingredient_id = t.id where ingredient_id = f.id;
  -- Meal and plan rows (columns added by meal_items.sql).
  update meal_recipes       set ingredient_id = t.id where ingredient_id = f.id;
  update meal_plan_entries  set ingredient_id = t.id where ingredient_id = f.id;
  delete from ingredients where id = f.id;

  -- Fill any details the surviving item is missing, and remember the merged
  -- item's name (and any names merged into it before) in `aliases`, so the
  -- next time someone types "Parsley" it links to "Fresh Parsley" by itself.
  -- Saving aliases also links any unlinked row that already says it.
  update ingredients set
    default_unit = coalesce(t.default_unit, f.default_unit),
    quantity     = coalesce(t.quantity, f.quantity),
    location_id  = coalesce(t.location_id, f.location_id),
    notes        = coalesce(t.notes, f.notes),
    image_path   = coalesce(t.image_path, f.image_path),
    aliases      = coalesce((
      select array_agg(a order by a)
      from (
        select distinct on (item_key(x)) x as a
        from unnest(coalesce(t.aliases, '{}') || f.name || coalesce(f.aliases, '{}')) x
        where item_key(x) is not null
          and item_key(x) is distinct from item_key(t.name)
        order by item_key(x), x
      ) s
    ), '{}')
  where id = t.id;
end;
$$;

revoke execute on function public.merge_ingredients(uuid, uuid) from public, anon;
grant  execute on function public.merge_ingredients(uuid, uuid) to authenticated;
