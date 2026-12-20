"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import { getOrCreatePantry } from "@/lib/pantry";
import {
  planGroceryActions,
  type Candidate,
  type ExistingItem,
} from "@/lib/planGrocery";
import { parseQuantity } from "@/lib/quantity";
import type { GroceryList } from "@/lib/database.types";

// A recipe line's amount as a number. Ranges ("2-3", "2 to 3") count as the
// larger end, since that's what to have on hand.
function recipeAmount(raw: string | null): number | null {
  const text = (raw ?? "").trim();
  const range = /^(.+?)\s*(?:-|–|to)\s*(.+)$/.exec(text);
  if (range) {
    const hi = parseQuantity(range[2]);
    if (hi != null) return hi;
  }
  return parseQuantity(text);
}

// Gather every recipe and catalog item in the week's plan, collect what they
// need, and add the ones not already in the pantry or on the grocery list.
export async function addPlanToGroceryList() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // 1. What the plan holds: recipes, and catalog items placed on their own
  //    (directly, or inside a legacy meal entry). Notes aren't shopping.
  const { data: entries } = await supabase
    .from("meal_plan_entries")
    .select("recipe_id, meal_id, ingredient_id");

  const recipeIds = new Set<string>();
  const mealIds = new Set<string>();
  // One element per occurrence: an item planned twice is needed twice.
  const itemIds: string[] = [];
  for (const e of entries ?? []) {
    if (e.recipe_id) recipeIds.add(e.recipe_id);
    if (e.meal_id) mealIds.add(e.meal_id);
    if (e.ingredient_id) itemIds.push(e.ingredient_id);
  }
  if (mealIds.size > 0) {
    const { data: mr } = await supabase
      .from("meal_recipes")
      .select("recipe_id, ingredient_id")
      .in("meal_id", [...mealIds]);
    for (const row of mr ?? []) {
      if (row.recipe_id) recipeIds.add(row.recipe_id);
      if (row.ingredient_id) itemIds.push(row.ingredient_id);
    }
  }

  if (recipeIds.size === 0 && itemIds.length === 0) {
    redirect(
      "/plan?msg=" +
        encodeURIComponent("No recipes or items in the plan yet."),
    );
  }

  // 2. Target grocery list: the favorite, else the oldest.
  const { data: lists } = await supabase
    .from("grocery_lists")
    .select("*")
    .eq("kind", "grocery")
    .eq("is_archived", false)
    .order("created_at", { ascending: true });
  const grocery = (lists as GroceryList[]) ?? [];
  const target = grocery.find((l) => l.is_favorite) ?? grocery[0];
  if (!target) {
    redirect(
      "/plan?error=" + encodeURIComponent("Create a grocery list first."),
    );
  }

  const pantry = await getOrCreatePantry();

  const pantryId = pantry?.id ?? null;

  // Catalog items already in the pantry: a homemade item that's on hand
  // doesn't need making, so its recipe isn't expanded.
  const inPantry = new Set<string>();
  if (pantryId) {
    const { data: pRows } = await supabase
      .from("grocery_list_items")
      .select("ingredient_id")
      .eq("list_id", pantryId)
      .not("ingredient_id", "is", null);
    for (const r of pRows ?? []) if (r.ingredient_id) inPantry.add(r.ingredient_id);
  }

  // 3. Recipe ingredients + the catalog details for inheriting unit/location.
  //    Homemade items (catalog items made from a recipe) are cooked, not
  //    bought: in their place the plan pulls in *their* recipe's ingredients,
  //    which go through the same rules — and may themselves be homemade.
  type RecIng = {
    ingredient_id: string | null;
    free_text: string | null;
    unit: string | null;
    quantity: string | null;
  };
  type CatInfo = {
    name: string;
    default_unit: string | null;
    location_id: string | null;
    recipe_id: string | null;
  };
  const ingMap = new Map<string, CatInfo>();
  const recIngs: RecIng[] = [];
  const homemade = new Set<string>(); // names, for the result message
  const expanded = new Set<string>(); // recipe ids already pulled in
  let pending = [...recipeIds];

  // Catalog items planned on their own go through the same rules as a recipe
  // line for that item: a homemade one not in the pantry pulls in its recipe.
  const itemCatalogIds = [...new Set(itemIds)];
  if (itemCatalogIds.length > 0) {
    const { data: ings } = await supabase
      .from("ingredients")
      .select("id, name, default_unit, location_id, recipe_id")
      .in("id", itemCatalogIds);
    for (const i of ings ?? [])
      ingMap.set(i.id, {
        name: i.name,
        default_unit: i.default_unit,
        location_id: i.location_id,
        recipe_id: i.recipe_id,
      });
    const extra = new Set<string>();
    for (const id of itemIds) {
      const cat = ingMap.get(id);
      if (!cat) continue; // deleted from the catalog since
      if (cat.recipe_id && !inPantry.has(id)) {
        homemade.add(cat.name);
        if (!recipeIds.has(cat.recipe_id)) extra.add(cat.recipe_id);
        continue;
      }
      recIngs.push({
        ingredient_id: id,
        free_text: cat.name,
        unit: cat.default_unit,
        quantity: "1",
      });
    }
    pending = [...pending, ...extra];
  }

  while (pending.length > 0) {
    for (const id of pending) expanded.add(id);
    const { data: rows } = await supabase
      .from("recipe_ingredients")
      .select("ingredient_id, free_text, unit, quantity")
      .eq("is_heading", false) // headings aren't shopping items
      .eq("made_here", false) // made in an earlier step (levain…): never bought
      .in("recipe_id", pending);
    const batch = (rows as RecIng[]) ?? [];

    const unknownIds = [
      ...new Set(batch.map((r) => r.ingredient_id).filter((x): x is string => !!x && !ingMap.has(x))),
    ];
    if (unknownIds.length > 0) {
      const { data: ings } = await supabase
        .from("ingredients")
        .select("id, name, default_unit, location_id, recipe_id")
        .in("id", unknownIds);
      for (const i of ings ?? [])
        ingMap.set(i.id, {
          name: i.name,
          default_unit: i.default_unit,
          location_id: i.location_id,
          recipe_id: i.recipe_id,
        });
    }

    const next = new Set<string>();
    for (const r of batch) {
      const cat = r.ingredient_id ? ingMap.get(r.ingredient_id) : undefined;
      if (cat?.recipe_id) {
        // Already have it made? Then it's an ordinary pantry hit below.
        if (r.ingredient_id && inPantry.has(r.ingredient_id)) {
          recIngs.push(r);
          continue;
        }
        homemade.add(cat.name);
        if (!expanded.has(cat.recipe_id)) next.add(cat.recipe_id);
        continue;
      }
      recIngs.push(r);
    }
    pending = [...next];
  }

  const candidates: Candidate[] = recIngs
    .filter((r) => (r.free_text ?? "").trim() || r.ingredient_id)
    .map((r) => {
      const cat = r.ingredient_id ? ingMap.get(r.ingredient_id) : undefined;
      return {
        ingredient_id: r.ingredient_id,
        // A linked ingredient goes on the list under its catalog name, so
        // "Garlic Cloves" from one recipe and "Garlic" from another are one item.
        name: cat?.name ?? r.free_text ?? "",
        unit: r.unit ?? null,
        location_id: cat?.location_id ?? null,
        // The recipe amount, summed per unit across the week by the planner.
        // A line with no usable amount ("to taste") goes on with none; a
        // catalog item planned on its own counts as 1.
        quantity: recipeAmount(r.quantity),
      };
    });

  // 4. Existing items on the target grocery list + the pantry, tagged by source
  //    so the planner can move pantry items and bump grocery items.
  const listIds = [target!.id, ...(pantryId ? [pantryId] : [])];
  const { data: existingRows } = await supabase
    .from("grocery_list_items")
    .select("id, list_id, ingredient_id, free_text, quantity, unit")
    .in("list_id", listIds);
  const existing: ExistingItem[] = (existingRows ?? []).map((r) => ({
    id: r.id,
    ingredient_id: r.ingredient_id,
    free_text: r.free_text,
    quantity: r.quantity,
    unit: r.unit,
    source: r.list_id === pantryId ? "pantry" : "grocery",
  }));

  // 5. Plan quantity bumps and new inserts. Ingredients the pantry already
  //    covers come back in `skipped` and are never written anywhere — the
  //    pantry is left exactly as it was.
  const { increments, inserts, skipped } = planGroceryActions(
    candidates,
    existing,
  );

  // Bump the quantity on items already on the grocery list.
  await Promise.all(
    increments.map((inc) =>
      supabase
        .from("grocery_list_items")
        .update({ quantity: inc.quantity, unit: inc.unit })
        .eq("id", inc.id),
    ),
  );

  // Insert brand-new items with the recipe quantity.
  if (inserts.length > 0) {
    await supabase.from("grocery_list_items").insert(
      inserts.map((c) => ({
        list_id: target!.id,
        free_text: c.name,
        ingredient_id: c.ingredient_id,
        unit: c.unit,
        location_id: c.location_id,
        quantity: c.quantity,
        added_by: user?.id ?? null,
        origin: "recipe",
      })),
    );
  }

  const affected = increments.length + inserts.length;

  // Name the first few skips so the message is concrete; a long tail becomes
  // "and N more" rather than a wall of text on a phone.
  const SHOWN = 4;
  const names = skipped.map((s) => s.name);
  const shown = names.slice(0, SHOWN);
  const rest = names.length - shown.length;
  const skippedLabel =
    names.length === 0
      ? ""
      : shown.join(", ") + (rest > 0 ? `, and ${rest} more` : "");

  revalidatePath("/lists");
  // The pantry is no longer touched by this action, so it needs no revalidate.
  const params = new URLSearchParams({
    added: String(affected),
    list: target!.name,
  });
  if (names.length > 0) {
    params.set("skipped", String(names.length));
    params.set("pantry", skippedLabel);
  }
  if (homemade.size > 0) params.set("homemade", [...homemade].sort().join(", "));
  redirect("/plan?" + params.toString());
}
