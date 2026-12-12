import { createClient } from "@/lib/supabase/server";
import { itemKey } from "@/lib/itemKey";
import type { UnlinkedGroup } from "@/components/UnlinkedReview";
import type { PickerItem } from "@/components/ItemPicker";

// The family's catalog in the shape the item picker needs.
export async function loadPickerCatalog(): Promise<PickerItem[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("ingredients")
    .select("id, name, default_unit, aliases")
    .order("name", { ascending: true });
  return (data as PickerItem[]) ?? [];
}

// Recipe ingredient rows with no catalog item, grouped by wording (most-used
// first, so linking the top of the list clears the most warnings).
export async function loadUnlinkedGroups(recipeId?: string): Promise<UnlinkedGroup[]> {
  const supabase = await createClient();
  let q = supabase
    .from("recipe_ingredients")
    .select("id, free_text, quantity, unit, sort_order, recipe_id, recipes!inner(id, title)")
    .is("ingredient_id", null)
    .eq("is_heading", false)
    .limit(5000);
  if (recipeId) q = q.eq("recipe_id", recipeId);
  const { data } = await q;

  type Row = {
    id: string;
    free_text: string | null;
    quantity: string | null;
    unit: string | null;
    sort_order: number;
    recipe_id: string;
    recipes: { id: string; title: string } | { id: string; title: string }[];
  };
  const groups = new Map<string, UnlinkedGroup & { order: number }>();
  for (const r of (data as Row[]) ?? []) {
    const key = itemKey(r.free_text);
    if (!key) continue;
    const recipe = Array.isArray(r.recipes) ? r.recipes[0] : r.recipes;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        text: (r.free_text ?? "").trim(),
        rowIds: [],
        recipes: [],
        amountInText: false,
        order: r.sort_order,
      };
      groups.set(key, g);
    }
    g.rowIds.push(r.id);
    if (!(r.quantity ?? "").trim() && !(r.unit ?? "").trim()) g.amountInText = true;
    if (recipe && !g.recipes.some((x) => x.id === recipe.id)) g.recipes.push(recipe);
  }
  const list = [...groups.values()];
  list.sort(
    recipeId
      ? (a, b) => a.order - b.order
      : (a, b) => b.rowIds.length - a.rowIds.length || a.text.localeCompare(b.text),
  );
  return list.map(({ order: _order, ...g }) => g);
}
