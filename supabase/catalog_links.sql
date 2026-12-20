-- =============================================================================
-- Recipe App — one master item per thing
--
-- Every recipe ingredient, pantry item and grocery item points at a single row
-- in `ingredients` (the family's master item catalog), so "Rice", "rice" and
-- "Rices" are the same item everywhere.
--
--   * item_key(text)      — the normalized form two spellings are compared by
--                            (case, punctuation, spacing and simple plurals
--                            ignored). Mirrored in src/lib/itemKey.ts.
--   * ingredients.aliases — names merged into an item ("Parsley" merged into
--                            "Fresh Parsley"). Never shown as the item's name;
--                            they only make later rows with that wording link
--                            to the surviving item by themselves.
--   * Auto-link triggers  — any row saved with a name and no ingredient_id is
--                            linked to the item whose name or alias matches.
--                            Pantry rows that match nothing create a new item
--                            (everything in the pantry must be a real item);
--                            grocery rows may stay unknown (family members
--                            typing on the fly); recipe rows stay unlinked and
--                            show a warning in the app until someone links them.
--   * When an item is created, renamed or gains an alias, every unlinked row
--     with that wording is linked to it.
--   * merge_ingredients() — fold a duplicate item into another, remembering
--                            the duplicate's name in the survivor's aliases.
--   * A new or renamed item takes its name back from any item that remembered
--     it from a merge.
--
-- Safe to run more than once. Apply after schema.sql (and restore.sql).
-- =============================================================================

alter table ingredients add column if not exists aliases text[] default '{}';
-- Recipe lines made in an earlier step of the same recipe (a levain, a roux):
-- never linked to the catalog, never put on the grocery list.
alter table recipe_ingredients add column if not exists made_here boolean not null default false;

-- ---- normalization ----------------------------------------------------------
create or replace function public.item_key(t text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  k text;
  w text;
begin
  if t is null then return null; end if;
  k := lower(t);
  k := regexp_replace(k, '[^a-z0-9]+', ' ', 'g');
  k := btrim(k);
  if k = '' then return null; end if;
  -- Singularize the last word: berries→berry, tomatoes→tomato, eggs→egg.
  w := substring(k from '([a-z]+)$');
  if w is not null and length(w) > 3 then
    if w ~ 'ies$' then
      k := regexp_replace(k, 'ies$', 'y');
    elsif w ~ 'ie$' then
      k := regexp_replace(k, 'ie$', 'y');
    elsif w ~ '(oes|ches|shes|xes|sses)$' then
      k := regexp_replace(k, 'es$', '');
    elsif w ~ '[^s]s$' then
      k := regexp_replace(k, 's$', '');
    end if;
  end if;
  return k;
end;
$$;

-- The family's item whose name (preferred) or an alias matches the text.
create or replace function public.find_ingredient(p_family uuid, p_text text)
returns uuid
language sql
stable
set search_path = public
as $$
  with k as (select item_key(p_text) as key)
  select i.id
  from ingredients i, k
  where k.key is not null
    and i.family_id = p_family
    and (item_key(i.name) = k.key
         or exists (select 1 from unnest(coalesce(i.aliases, '{}')) a
                    where item_key(a) = k.key))
  order by (item_key(i.name) = k.key) desc, i.created_at
  limit 1;
$$;

-- ---- auto-link: grocery + pantry items -------------------------------------
create or replace function public.link_list_item()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_family uuid;
  v_kind   text;
  v_id     uuid;
  v_name   text;
begin
  if new.ingredient_id is not null or coalesce(btrim(new.free_text), '') = '' then
    return new;
  end if;
  select family_id, kind into v_family, v_kind
  from grocery_lists where id = new.list_id;
  if v_family is null then return new; end if;

  v_id := find_ingredient(v_family, new.free_text);

  -- Everything in the pantry is a real item: create one if nothing matches.
  if v_id is null and v_kind = 'pantry' then
    v_name := btrim(regexp_replace(new.free_text, '\s+', ' ', 'g'));
    -- The new item's own trigger (link_rows_to_ingredient) links every
    -- unlinked row with this name, and on an UPDATE that would include the
    -- row being written right now. Postgres refuses that ("tuple to be
    -- updated was already modified", 27000), which rejected every move of an
    -- unmatched item into the pantry and parked the phone's sync queue behind
    -- it. Name this row so that trigger leaves it alone; it's linked below.
    perform set_config('app.linking_list_item', new.id::text, true);
    insert into ingredients (family_id, name, default_unit, location_id)
    values (v_family, v_name, new.unit, new.location_id)
    on conflict do nothing
    returning id into v_id;
    perform set_config('app.linking_list_item', '', true);
    if v_id is null then v_id := find_ingredient(v_family, v_name); end if;
  end if;

  new.ingredient_id := v_id;
  return new;
end;
$$;

drop trigger if exists trg_link_list_item on grocery_list_items;
create trigger trg_link_list_item
  before insert or update of free_text, list_id, ingredient_id on grocery_list_items
  for each row execute function link_list_item();

-- ---- one entry per item per list ------------------------------------------
-- When an item arrives on a list (added, moved over from the pantry/cart,
-- added from the meal plan, synced from an offline phone) and that list
-- already has it, the entry already there is kept and the arriving one is
-- dropped. Same item = same catalog item, or same spelling for ad-hoc items.
create or replace function public.dedupe_list_item()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from grocery_list_items o
    where o.list_id = new.list_id
      and o.id <> new.id
      and ((new.ingredient_id is not null and o.ingredient_id = new.ingredient_id)
        or (new.ingredient_id is null and o.ingredient_id is null
            and item_key(o.free_text) = item_key(new.free_text)))
  ) then
    delete from grocery_list_items where id = new.id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_dedupe_list_item on grocery_list_items;
create trigger trg_dedupe_list_item
  after insert or update of list_id, ingredient_id, free_text on grocery_list_items
  for each row execute function dedupe_list_item();

revoke execute on function public.dedupe_list_item() from public, anon, authenticated;

-- ---- auto-link: recipe ingredients (never creates items) -------------------
create or replace function public.link_recipe_ingredient()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_family uuid;
begin
  -- Lines made in an earlier step of the same recipe (a levain, a roux) are
  -- never catalog items.
  if new.made_here then
    new.ingredient_id := null;
    return new;
  end if;
  if new.is_heading or new.ingredient_id is not null
     or coalesce(btrim(new.free_text), '') = '' then
    return new;
  end if;
  select family_id into v_family from recipes where id = new.recipe_id;
  if v_family is null then return new; end if;
  new.ingredient_id := find_ingredient(v_family, new.free_text);
  return new;
end;
$$;

drop trigger if exists trg_link_recipe_ingredient on recipe_ingredients;
create trigger trg_link_recipe_ingredient
  before insert or update of free_text, ingredient_id, is_heading, made_here on recipe_ingredients
  for each row execute function link_recipe_ingredient();

-- ---- new / renamed / aliased item → link matching unlinked rows -------------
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

drop trigger if exists trg_link_rows_to_ingredient on ingredients;
create trigger trg_link_rows_to_ingredient
  after insert or update of name, aliases on ingredients
  for each row execute function link_rows_to_ingredient();

-- ---- merge a duplicate item into another -----------------------------------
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
revoke execute on function public.link_list_item()           from public, anon, authenticated;
revoke execute on function public.link_recipe_ingredient()   from public, anon, authenticated;
revoke execute on function public.link_rows_to_ingredient()  from public, anon, authenticated;

-- =============================================================================
-- Backfill
-- =============================================================================

-- 1. Seed the catalog from the pantry (one item per distinct spelling).
insert into ingredients (family_id, name, default_unit, location_id)
select distinct on (l.family_id, item_key(gi.free_text))
       l.family_id, btrim(regexp_replace(gi.free_text, '\s+', ' ', 'g')), gi.unit, gi.location_id
from grocery_list_items gi
join grocery_lists l on l.id = gi.list_id
where l.kind = 'pantry'
  and gi.ingredient_id is null
  and item_key(gi.free_text) is not null
  and find_ingredient(l.family_id, gi.free_text) is null
order by l.family_id, item_key(gi.free_text), gi.created_at
on conflict do nothing;

-- 2. Seed recipe wordings that are already clean item names (letters only,
--    at most three words) and used by two or more recipes: Salt, Olive Oil,
--    Garlic… Messier wordings ("(170g) Unsalted Butter, Melted") are left for
--    the review screen.
insert into ingredients (family_id, name)
select distinct on (r.family_id, item_key(ri.free_text))
       r.family_id, initcap(btrim(regexp_replace(ri.free_text, '\s+', ' ', 'g')))
from recipe_ingredients ri
join recipes r on r.id = ri.recipe_id
where not ri.is_heading
  and ri.ingredient_id is null
  and btrim(ri.free_text) ~ '^[A-Za-z][A-Za-z &''-]*$'
  and btrim(ri.free_text) !~* '^of '
  and array_length(regexp_split_to_array(btrim(ri.free_text), '\s+'), 1) <= 3
  and find_ingredient(r.family_id, ri.free_text) is null
  and (select count(distinct ri2.recipe_id)
         from recipe_ingredients ri2 join recipes r2 on r2.id = ri2.recipe_id
        where r2.family_id = r.family_id and not ri2.is_heading
          and item_key(ri2.free_text) = item_key(ri.free_text)) >= 2
order by r.family_id, item_key(ri.free_text), ri.free_text
on conflict do nothing;

-- 3. Safety net: link anything still unlinked that now matches.
update recipe_ingredients ri
   set ingredient_id = find_ingredient(r.family_id, ri.free_text)
  from recipes r
 where r.id = ri.recipe_id and ri.ingredient_id is null and not ri.is_heading
   and find_ingredient(r.family_id, ri.free_text) is not null;

update grocery_list_items gi
   set ingredient_id = find_ingredient(l.family_id, gi.free_text)
  from grocery_lists l
 where l.id = gi.list_id and gi.ingredient_id is null
   and find_ingredient(l.family_id, gi.free_text) is not null;

-- 4. The catalog is the only source for an item's name, photo, notes and
--    location; the app shows those from the catalog for every linked row.
--    Move any photo / notes / location kept only on a linked list or pantry
--    row up to its catalog item so nothing disappears from view.
update ingredients i set
  notes       = coalesce(i.notes, x.notes),
  image_path  = coalesce(i.image_path, x.image_path),
  location_id = coalesce(i.location_id, x.location_id)
from (
  select ingredient_id,
         (array_agg(notes order by updated_at desc) filter (where notes is not null))[1] notes,
         (array_agg(image_path order by updated_at desc) filter (where image_path is not null))[1] image_path,
         (array_agg(location_id order by updated_at desc) filter (where location_id is not null))[1] location_id
  from grocery_list_items
  where ingredient_id is not null
  group by ingredient_id
) x
where x.ingredient_id = i.id
  and ((i.notes is null and x.notes is not null)
    or (i.image_path is null and x.image_path is not null)
    or (i.location_id is null and x.location_id is not null));

-- 5. One item per normalized name from here on (run last, after seeding).
create unique index if not exists ingredients_family_item_key
  on ingredients (family_id, item_key(name));

-- 6. Homemade items: a catalog item can be made from a recipe (pizza dough,
--    stock…). The meal plan never puts these on the grocery list. Deferred so
--    a backup restore can insert ingredients before recipes.
alter table ingredients add column if not exists recipe_id uuid
  references recipes(id) on delete set null deferrable initially deferred;
create index if not exists ingredients_recipe_id_idx on ingredients (recipe_id);
