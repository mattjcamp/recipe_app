// Recipe categories: a recipe can be in several, and the family keeps a list
// of names (recipe_categories) where any can be pinned to list first.
//
// The list is also kept in localStorage so the Recipes tab can group and order
// by category with no connection.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Recipe, RecipeCategory } from "@/lib/database.types";

export type CategoryInfo = Pick<RecipeCategory, "id" | "name" | "pinned">;

/** A recipe's categories. Rows cached before multi-category fall back to `category`. */
export function categoriesOf(
  r: Pick<Recipe, "category"> & { categories?: string[] | null },
): string[] {
  if (r.categories && r.categories.length) return r.categories;
  const one = r.category?.trim();
  return one ? [one] : [];
}

/**
 * Order category names: pinned first, then A to Z. Names that aren't in the
 * family list (shouldn't happen, but old cached data) sort with the unpinned.
 */
export function sortCategoryNames(
  names: Iterable<string>,
  list: CategoryInfo[],
): string[] {
  const pinned = new Set(
    list.filter((c) => c.pinned).map((c) => c.name.toLowerCase()),
  );
  return [...new Set(names)].sort((a, b) => {
    const pa = pinned.has(a.toLowerCase()) ? 0 : 1;
    const pb = pinned.has(b.toLowerCase()) ? 0 : 1;
    return pa - pb || a.localeCompare(b);
  });
}

export function isPinnedCategory(name: string, list: CategoryInfo[]) {
  const n = name.toLowerCase();
  return list.some((c) => c.pinned && c.name.toLowerCase() === n);
}

/** The family list itself, pinned first then A to Z. */
export function sortCategoryList(list: CategoryInfo[]): CategoryInfo[] {
  return [...list].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name),
  );
}

/** The family's list (RLS limits it to their family). Empty on error. */
export async function fetchCategoryList(
  supabase: SupabaseClient,
): Promise<CategoryInfo[]> {
  const { data, error } = await supabase
    .from("recipe_categories")
    .select("id, name, pinned")
    .order("name");
  if (error || !data) return [];
  return sortCategoryList(data as CategoryInfo[]);
}

// ---- local copy -------------------------------------------------------------

const STORAGE_KEY = "recipes.categoryList";

export function getCachedCategoryList(): CategoryInfo[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function cacheCategoryList(list: CategoryInfo[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // best effort
  }
}
