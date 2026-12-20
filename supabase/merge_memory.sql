-- =============================================================================
-- Recipe App — remember catalog merges
--
-- Merging "Parsley" into "Fresh Parsley" now keeps "Parsley" in Fresh Parsley's
-- `aliases`, so the next recipe line, pantry item or grocery item typed as
-- "Parsley" (same item_key: case, punctuation, spacing and simple plurals
-- ignored) links to Fresh Parsley by itself instead of staying unlinked or
-- creating a new "Parsley" item. Remembered names are never shown as the item's
-- name. Creating or renaming an item to a remembered name takes it back.
--
-- Same functions as catalog_links.sql and meal_items.sql (kept identical there).
-- Apply once to an existing database; safe to run more than once.
-- =============================================================================

create or replace function public.link_rows_to_ingredient()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_keys text[];
  v_renamed boolean := tg_op = 'INSERT';
begin
  if not v_renamed then
    v_renamed := new.name is distinct from old.name;
  end if;
  -- A real item with this name wins over a name remembered from a merge:
  -- other items stop treating it as theirs.
  if v_renamed and item_key(new.name) is not null then
    update ingredients o
       set aliases = array(select a from unnest(o.aliases) a
                           where item_key(a) is distinct from item_key(new.name))
     where o.family_id = new.family_id
       and o.id <> new.id
       and exists (select 1 from unnest(coalesce(o.aliases, '{}')) a
                   where item_key(a) = item_key(new.name));
  end if;

  select array_agg(distinct item_key(x)) into v_keys
  from unnest(array[new.name] || coalesce(new.aliases, '{}')) x
  where item_key(x) is not null;
  if v_keys is null then return null; end if;

  update recipe_ingredients ri
     set ingredient_id = new.id
    from recipes r
   where r.id = ri.recipe_id
     and r.family_id = new.family_id
     and ri.ingredient_id is null
     and not ri.is_heading
     and not ri.made_here
     and item_key(ri.free_text) = any(v_keys);

  update grocery_list_items gi
     set ingredient_id = new.id
    from grocery_lists l
   where l.id = gi.list_id
     and l.family_id = new.family_id
     and gi.ingredient_id is null
     and item_key(gi.free_text) = any(v_keys)
     -- the list row whose move created this item (see link_list_item)
     and gi.id::text is distinct from
         nullif(current_setting('app.linking_list_item', true), '');

  return null;
end;
$$;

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
revoke execute on function public.link_rows_to_ingredient()  from public, anon, authenticated;
