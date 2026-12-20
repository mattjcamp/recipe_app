"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import { findItem, itemKey } from "@/lib/itemKey";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type LinkedItem = {
  id: string;
  name: string;
  default_unit: string | null;
  aliases: string[] | null;
};
export type LinkResult =
  | { ok: true; item: LinkedItem }
  | { ok: false; message: string };

const ITEM_COLS = "id, name, default_unit, aliases";

// Find the family's item for a name (same normalization as the database, and
// names remembered from merges count), or create it. Creating an item makes the database link every unlinked recipe,
// pantry and list row with that wording.
async function findOrCreate(
  supabase: Supabase,
  familyId: string,
  rawName: string,
): Promise<LinkResult> {
  const name = rawName.replace(/\s+/g, " ").trim();
  const key = itemKey(name);
  if (!key) return { ok: false, message: "Item name is required." };

  const { data: all, error } = await supabase
    .from("ingredients")
    .select(ITEM_COLS)
    .eq("family_id", familyId);
  if (error) return { ok: false, message: error.message };
  const existing = findItem(name, all as LinkedItem[]);
  if (existing) return { ok: true, item: existing };

  const { data, error: insErr } = await supabase
    .from("ingredients")
    .insert({ family_id: familyId, name })
    .select(ITEM_COLS)
    .single();
  if (insErr || !data) {
    return { ok: false, message: insErr?.message ?? "Couldn't create the item." };
  }
  return { ok: true, item: data as LinkedItem };
}

// Promote an item someone typed onto a grocery list into the Item Catalog:
// create the catalog item (or reuse the one with that name), give it the
// entry's notes, location and photo where it has none, and link the entry.
export async function addListItemToCatalog(input: {
  itemId: string;
  name: string;
  notes: string | null;
  location_id: string | null;
  image_path: string | null;
}): Promise<LinkResult> {
  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "No family." };
  const supabase = await createClient();
  const res = await findOrCreate(supabase, family.familyId, input.name);
  if (!res.ok) return res;

  const { data: cur } = await supabase
    .from("ingredients")
    .select("notes, location_id, image_path")
    .eq("id", res.item.id)
    .maybeSingle();
  const fill: Record<string, string> = {};
  if (!cur?.notes && input.notes?.trim()) fill.notes = input.notes.trim();
  if (!cur?.location_id && input.location_id) fill.location_id = input.location_id;
  if (!cur?.image_path && input.image_path) fill.image_path = input.image_path;
  if (Object.keys(fill).length) {
    await supabase.from("ingredients").update(fill).eq("id", res.item.id);
  }

  await supabase
    .from("grocery_list_items")
    .update({ ingredient_id: res.item.id })
    .eq("id", input.itemId);

  revalidatePath("/family/catalog", "layout");
  revalidatePath("/lists", "layout");
  revalidatePath("/pantry");
  return res;
}

// Mark recipe lines as made in an earlier step of their own recipe (a levain):
// no catalog item, no warning, never on the grocery list.
export async function markMadeHere(rowIds: string[]): Promise<{ ok: boolean; message?: string }> {
  if (rowIds.length === 0) return { ok: true };
  const supabase = await createClient();
  const { error } = await supabase
    .from("recipe_ingredients")
    .update({ made_here: true, ingredient_id: null })
    .in("id", rowIds);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/recipes", "layout");
  revalidatePath("/family/catalog", "layout");
  return { ok: true };
}

/** Create a catalog item (or return the existing one with that name). */
export async function ensureIngredient(name: string): Promise<LinkResult> {
  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "No family." };
  const supabase = await createClient();
  const res = await findOrCreate(supabase, family.familyId, name);
  if (res.ok) revalidatePath("/family/catalog");
  return res;
}

// Point recipe lines (rowIds) at a catalog item, picked or newly created.
// Items have exactly one name: the recipe's wording is never stored as
// another name for the item.
export async function linkWording(input: {
  text: string;
  ingredientId?: string;
  newName?: string;
  rowIds?: string[];
}): Promise<LinkResult> {
  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "No family." };
  const supabase = await createClient();

  let item: LinkedItem;
  if (input.ingredientId) {
    const { data, error } = await supabase
      .from("ingredients")
      .select(ITEM_COLS)
      .eq("id", input.ingredientId)
      .maybeSingle();
    if (error || !data) return { ok: false, message: "That item no longer exists." };
    item = data as LinkedItem;
  } else if (input.newName) {
    const res = await findOrCreate(supabase, family.familyId, input.newName);
    if (!res.ok) return res;
    item = res.item;
  } else {
    return { ok: false, message: "Pick an item." };
  }

  if (input.rowIds?.length) {
    const { error } = await supabase
      .from("recipe_ingredients")
      .update({ ingredient_id: item.id })
      .in("id", input.rowIds);
    if (error) return { ok: false, message: error.message };
  }

  revalidatePath("/recipes", "layout");
  revalidatePath("/family/catalog", "layout");
  return { ok: true, item };
}

// Fold a duplicate item into another: every recipe, list and pantry row moves
// over, and the duplicate's name is remembered (in aliases) so later rows with
// that wording link to the surviving item by themselves.
export async function mergeIngredientForm(formData: FormData) {
  const from = String(formData.get("id") || "");
  const into = String(formData.get("into") || "");
  if (!from || !into) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("merge_ingredients", {
    p_from: from,
    p_into: into,
  });
  if (error) {
    redirect(`/family/catalog/${from}?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/family/catalog", "layout");
  revalidatePath("/recipes", "layout");
  revalidatePath("/pantry");
  revalidatePath("/lists", "layout");
  redirect(`/family/catalog/${into}`);
}

// Stop linking a name remembered from an earlier merge to this item.
export async function forgetMergedName(formData: FormData) {
  const id = String(formData.get("id") || "");
  const name = String(formData.get("name") || "");
  if (!id || !name) return;
  const supabase = await createClient();
  const { data } = await supabase
    .from("ingredients")
    .select("aliases")
    .eq("id", id)
    .maybeSingle();
  const key = itemKey(name);
  const kept = ((data?.aliases as string[] | null) ?? []).filter((a) => itemKey(a) !== key);
  const { error } = await supabase.from("ingredients").update({ aliases: kept }).eq("id", id);
  if (error) {
    redirect(`/family/catalog/${id}?error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/family/catalog", "layout");
}
