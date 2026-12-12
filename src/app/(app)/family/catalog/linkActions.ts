"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import { itemKey } from "@/lib/itemKey";
import { noteFromSplit, splitMeasure } from "@/lib/measure";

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

// Find the family's item for a name (same normalization as the database), or
// create it. Creating an item makes the database link every unlinked recipe,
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
  const existing = (all as LinkedItem[]).find((i) => itemKey(i.name) === key);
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

/** Create a catalog item (or return the existing one with that name). */
export async function ensureIngredient(name: string): Promise<LinkResult> {
  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "No family." };
  const supabase = await createClient();
  const res = await findOrCreate(supabase, family.familyId, name);
  if (res.ok) revalidatePath("/family/catalog");
  return res;
}

// Point a recipe wording at a catalog item.
//
//   applyAll — remember the wording as an alias of the item, so every recipe
//              (and future import) that says it links automatically.
//   rowIds   — specific recipe_ingredients rows to link right now (used when
//              the change should apply to this recipe only, or to re-point a
//              row that is already linked to something else).
export async function linkWording(input: {
  text: string;
  ingredientId?: string;
  newName?: string;
  rowIds?: string[];
  applyAll: boolean;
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

  const key = itemKey(input.text);
  if (input.applyAll && key && key !== itemKey(item.name)) {
    // One wording means one item: drop it from any other item's aliases.
    const { data: others } = await supabase
      .from("ingredients")
      .select("id, aliases")
      .eq("family_id", family.familyId)
      .neq("id", item.id);
    for (const o of (others as { id: string; aliases: string[] | null }[]) ?? []) {
      const kept = (o.aliases ?? []).filter((a) => itemKey(a) !== key);
      if (kept.length !== (o.aliases ?? []).length) {
        await supabase.from("ingredients").update({ aliases: kept }).eq("id", o.id);
      }
    }
    const aliases = item.aliases ?? [];
    if (!aliases.some((a) => itemKey(a) === key)) {
      const next = [...aliases, input.text.trim()];
      // Updating aliases makes the database link every unlinked row with it.
      const { error } = await supabase
        .from("ingredients")
        .update({ aliases: next })
        .eq("id", item.id);
      if (error) return { ok: false, message: error.message };
      item = { ...item, aliases: next };
    }
  }

  if (input.rowIds?.length) {
    const { error } = await supabase
      .from("recipe_ingredients")
      .update({ ingredient_id: item.id })
      .in("id", input.rowIds);
    if (error) return { ok: false, message: error.message };
    await moveTypedAmounts(supabase, input.rowIds, item.name);
  }

  revalidatePath("/recipes", "layout");
  revalidatePath("/family/catalog", "layout");
  return { ok: true, item };
}

// A line typed as "1 3/4 cups plus 2 tablespoons (226g) King Arthur Bread
// Flour" with empty quantity/unit would show only "Bread Flour" once linked.
// Move the amount into quantity/unit and the leftover detail into the recipe
// note. The original wording (free_text) is left untouched.
async function moveTypedAmounts(supabase: Supabase, rowIds: string[], itemName: string) {
  const { data } = await supabase
    .from("recipe_ingredients")
    .select("id, free_text, quantity, unit, note")
    .in("id", rowIds);
  type Row = { id: string; free_text: string | null; quantity: string | null; unit: string | null; note: string | null };
  for (const r of (data as Row[]) ?? []) {
    if ((r.quantity ?? "").trim() || (r.unit ?? "").trim()) continue;
    const split = splitMeasure(r.free_text ?? "");
    if (!split) continue;
    const note = [noteFromSplit(split, itemName), r.note?.trim()].filter(Boolean).join("; ");
    await supabase
      .from("recipe_ingredients")
      .update({ quantity: split.quantity, unit: split.unit || null, note: note || null })
      .eq("id", r.id);
  }
}

export async function removeAlias(formData: FormData) {
  const id = String(formData.get("id") || "");
  const alias = String(formData.get("alias") || "");
  if (!id) return;
  const supabase = await createClient();
  const { data } = await supabase
    .from("ingredients")
    .select("aliases")
    .eq("id", id)
    .maybeSingle();
  const next = ((data?.aliases as string[] | null) ?? []).filter((a) => a !== alias);
  await supabase.from("ingredients").update({ aliases: next }).eq("id", id);
  revalidatePath(`/family/catalog/${id}`);
}

// Fold a duplicate item into another: every recipe, list and pantry row moves
// over, and the duplicate's name is kept as an alias.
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
