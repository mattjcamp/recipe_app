import { redirect } from "next/navigation";
import { categoriesOf, fetchCategoryList } from "@/lib/recipeCategories";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import type { Meal, Recipe } from "@/lib/database.types";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";
import OnlineOnly from "../OnlineOnly";
import PlanWeek, { type MealPart } from "./PlanWeek";
import { addPlanToGroceryList } from "./actions";

export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{
    added?: string;
    list?: string;
    skipped?: string;
    pantry?: string;
    msg?: string;
    error?: string;
    homemade?: string;
  }>;
}) {
  const { added, list, skipped, pantry, msg, error, homemade } = await searchParams;
  const skippedCount = Number(skipped ?? 0);
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const [
    { data: meals },
    { data: recipes },
    { data: mealRecipes },
    { data: recIngs },
    { data: catalog },
    categoryList,
  ] = await Promise.all([
    supabase.from("meals").select("id, name").order("name"),
    supabase
      .from("recipes")
      .select("id, title, image_url, category, categories")
      .order("title"),
    supabase
      .from("meal_recipes")
      .select("meal_id, recipe_id, ingredient_id, note")
      .order("sort_order", { ascending: true }),
    supabase
      .from("recipe_ingredients")
      .select("recipe_id, free_text")
      .eq("is_heading", false),
    supabase.from("ingredients").select("id, name, image_path").order("name"),
    fetchCategoryList(supabase),
  ]);

  // recipe id -> its ingredient names (for searching the picker)
  const ingredientsByRecipe = new Map<string, string[]>();
  for (const ri of (recIngs as { recipe_id: string; free_text: string | null }[]) ??
    []) {
    if (!ri.free_text) continue;
    const arr = ingredientsByRecipe.get(ri.recipe_id) ?? [];
    arr.push(ri.free_text);
    ingredientsByRecipe.set(ri.recipe_id, arr);
  }

  // Sign recipe image paths for thumbnails (keyed by recipe id).
  const recipeRows =
    (recipes as Pick<Recipe, "id" | "title" | "image_url" | "category" | "categories">[]) ??
    [];
  const paths = recipeRows.map((r) => r.image_url).filter(Boolean) as string[];
  const recipeThumbs: Record<string, string> = {};
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL);
    const byPath: Record<string, string> = {};
    for (const s of signed ?? [])
      if (s.signedUrl && s.path) byPath[s.path] = s.signedUrl;
    for (const r of recipeRows)
      if (r.image_url && byPath[r.image_url])
        recipeThumbs[r.id] = byPath[r.image_url];
  }

  return (
    <div>
      <h1 className="mb-3 text-xl font-semibold">Meal plan</h1>

      {added && (
        <div className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          <p>
            Added {added} {Number(added) === 1 ? "item" : "items"}
            {list ? ` to ${list}` : ""}
            {Number(added) === 0 ? " — everything's already covered." : "."}
          </p>
          {/* Say what the pantry absorbed, so an ingredient missing from the
              list reads as deliberate rather than as a bug. */}
          {skippedCount > 0 && (
            <p className="mt-1 text-emerald-800/80">
              Skipped {skippedCount}{" "}
              {skippedCount === 1 ? "ingredient" : "ingredients"} already in
              your pantry{pantry ? `: ${pantry}` : ""}.
            </p>
          )}
          {homemade && (
            <p className="mt-1 text-emerald-800/80">
              Homemade — added their recipe&apos;s ingredients instead: {homemade}.
            </p>
          )}
        </div>
      )}
      {msg && (
        <p className="mb-3 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
          {msg}
        </p>
      )}
      {error && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}


      <PlanWeek
        categoryList={categoryList}
        familyId={family.familyId}
        meals={(meals as Pick<Meal, "id" | "name">[]) ?? []}
        recipes={recipeRows.map((r) => ({
          id: r.id,
          name: r.title,
          categories: categoriesOf(r),
          search: [r.title, ...(ingredientsByRecipe.get(r.id) ?? [])]
            .join(" ")
            .toLowerCase(),
        }))}
        items={
          (catalog as { id: string; name: string; image_path: string | null }[]) ??
          []
        }
        mealParts={(mealRecipes as MealPart[]) ?? []}
        recipeThumbs={recipeThumbs}
      />

      {/* Server action: needs a round trip, so it's hidden rather than left
          looking tappable on a cached page with no connection. */}
      <OnlineOnly>
        <form action={addPlanToGroceryList} className="mt-6">
          <button className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700">
            Add this week&apos;s ingredients to grocery list
          </button>
        </form>
      </OnlineOnly>
    </div>
  );
}
