-- =============================================================================
-- Recipe App — price log for Item Catalog items
--
-- Each row is one price seen for a catalog item at a store: "Olive Oil,
-- ShopRite, $8.99 for 16.9 fl oz on Dec 21". The app works out a unit price
-- ($/oz, $/fl oz, $/sq ft, $/each…) from price ÷ size so different stores and pack
-- sizes can be compared fairly (see src/lib/unitPrice.ts).
--
--   store       where it was seen ("ShopRite", "Corrado's")
--   price       what the package cost, in dollars
--   size, unit  how much was in it (16.9 + "fl oz"); both optional, but no
--               unit price without them
--   seen_on     the date on the shelf tag or receipt
--
-- Prices go when their catalog item is deleted, move with it when it is merged
-- into another item, and are included in family backups.
--
-- Safe to run more than once. Apply after schema.sql, merge_memory.sql and
-- restore.sql: it re-creates merge_ingredients() and restore_family_data().
-- =============================================================================

create table if not exists item_prices (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references families(id) on delete cascade,
  ingredient_id uuid not null references ingredients(id) on delete cascade,
  store         text not null check (length(btrim(store)) > 0),
  price         numeric(10,2) not null check (price >= 0),
  size          numeric check (size is null or size > 0),
  unit          text,
  seen_on       date not null default current_date,
  notes         text,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists item_prices_ingredient_id_idx on item_prices (ingredient_id);
create index if not exists item_prices_family_id_idx on item_prices (family_id);

alter table item_prices enable row level security;

drop policy if exists item_prices_all on item_prices;
create policy item_prices_all on item_prices
  for all using (is_family_member(family_id))
  with check (
    is_family_member(family_id)
    -- the item must belong to the same family
    and exists (select 1 from ingredients i
                where i.id = ingredient_id and i.family_id = item_prices.family_id)
  );

grant select, insert, update, delete on item_prices to authenticated;

-- ---- merging catalog items moves their prices too ---------------------------
-- Same as merge_memory.sql plus the item_prices line; without it a merge would
-- delete the duplicate's prices (on delete cascade).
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
  -- Price log (item_prices.sql).
  update item_prices        set ingredient_id = t.id where ingredient_id = f.id;
  delete from ingredients where id = f.id;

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

-- ---- backups: restore the price log too -------------------------------------
-- Same as restore.sql plus item_prices (wiped with ingredients via cascade,
-- re-inserted after them). Older backups without item_prices restore fine.
create or replace function public.restore_family_data(payload jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_family uuid;
begin
  if v_uid is null then
    raise exception 'You must be signed in to restore a backup';
  end if;

  select fm.family_id into v_family
  from family_members fm
  where fm.user_id = v_uid and fm.role = 'owner'
  limit 1;

  if v_family is null then
    raise exception 'Only the family owner can restore a backup';
  end if;

  -- 1. Wipe the family's current content (children before parents).
  delete from item_prices where family_id = v_family;
  delete from meal_plan_entries where family_id = v_family;
  delete from meal_recipes where meal_id in (select id from meals where family_id = v_family);
  delete from meals where family_id = v_family;
  delete from grocery_list_items where list_id in (select id from grocery_lists where family_id = v_family);
  delete from grocery_lists where family_id = v_family;
  delete from pantry_items where family_id = v_family;
  delete from recipe_ingredients where recipe_id in (select id from recipes where family_id = v_family);
  delete from recipes where family_id = v_family;
  delete from ingredients where family_id = v_family;
  delete from locations where family_id = v_family;

  -- 2. Re-insert from the backup (parents before children).
  insert into locations select * from jsonb_populate_recordset(null::locations,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'locations','[]'::jsonb)) r));

  insert into ingredients select * from jsonb_populate_recordset(null::ingredients,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'ingredients','[]'::jsonb)) r));

  insert into recipes select * from jsonb_populate_recordset(null::recipes,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family), 'created_by', to_jsonb(v_uid))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'recipes','[]'::jsonb)) r));

  insert into recipe_ingredients select * from jsonb_populate_recordset(null::recipe_ingredients,
    coalesce(payload->'tables'->'recipe_ingredients','[]'::jsonb));

  insert into grocery_lists select * from jsonb_populate_recordset(null::grocery_lists,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'grocery_lists','[]'::jsonb)) r));

  insert into grocery_list_items select * from jsonb_populate_recordset(null::grocery_list_items,
    (select coalesce(jsonb_agg(r || jsonb_build_object('added_by', to_jsonb(v_uid))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'grocery_list_items','[]'::jsonb)) r));

  insert into pantry_items select * from jsonb_populate_recordset(null::pantry_items,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'pantry_items','[]'::jsonb)) r));

  insert into meals select * from jsonb_populate_recordset(null::meals,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'meals','[]'::jsonb)) r));

  insert into meal_recipes select * from jsonb_populate_recordset(null::meal_recipes,
    coalesce(payload->'tables'->'meal_recipes','[]'::jsonb));

  insert into meal_plan_entries select * from jsonb_populate_recordset(null::meal_plan_entries,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'meal_plan_entries','[]'::jsonb)) r));

  insert into item_prices select * from jsonb_populate_recordset(null::item_prices,
    (select coalesce(jsonb_agg(r || jsonb_build_object('family_id', to_jsonb(v_family), 'created_by', to_jsonb(v_uid))), '[]'::jsonb)
       from jsonb_array_elements(coalesce(payload->'tables'->'item_prices','[]'::jsonb)) r));
end;
$$;

revoke execute on function public.restore_family_data(jsonb) from public, anon;
grant  execute on function public.restore_family_data(jsonb) to authenticated;

-- Make PostgREST pick up the new table straight away.
notify pgrst, 'reload schema';
