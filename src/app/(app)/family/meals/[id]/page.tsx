import { notFound } from "next/navigation";
import { categoriesOf, fetchCategoryList } from "@/lib/recipeCategories";
import { createClient } from "@/lib/supabase/server";
import type { Meal, Recipe } from "@/lib/database.types";
import MealEditor, { type MealPartRow } from "./MealEditor";

type One<T> = T | T[] | null; // PostgREST to-one embed; typed loosely
type MealPartJoin = {
  id: string;
  recipe_id: string | null;
  ingredient_id: string | null;
  note: string | null;
  recipes: One<{ title: string }>;
  ingredients: One<{ name: string }>;
};
const one = <T,>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

export default async function MealDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: meal } = await supabase
    .from("meals")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!meal) notFound();
  const m = meal as Meal;

  const [
    { data: mealRecipes },
    { data: recipes },
    { data: ingRows },
    { data: catalog },
    categoryList,
  ] = await Promise.all([
      supabase
        .from("meal_recipes")
        .select(
          "id, recipe_id, ingredient_id, note, recipes(title), ingredients(name)",
        )
        .eq("meal_id", id)
        .order("sort_order", { ascending: true }),
      supabase
        .from("recipes")
        .select("id, title, category, categories")
        .order("title"),
      supabase
        .from("recipe_ingredients")
        .select("recipe_id, free_text, is_heading"),
      supabase.from("ingredients").select("id, name, image_path").order("name"),
      fetchCategoryList(supabase),
    ]);

  const rows: MealPartRow[] = ((mealRecipes as MealPartJoin[]) ?? []).map(
    (mp) =>
      mp.recipe_id
        ? {
            id: mp.id,
            kind: "recipe",
            refId: mp.recipe_id,
            label: one(mp.recipes)?.title ?? "(untitled)",
          }
        : mp.ingredient_id
          ? {
              id: mp.id,
              kind: "item",
              refId: mp.ingredient_id,
              label: one(mp.ingredients)?.name ?? "(removed)",
            }
          : { id: mp.id, kind: "note", refId: "", label: "", note: mp.note ?? "" },
  );

  // Collect ingredient names per recipe so the picker can search on them.
  const ingredientsByRecipe = new Map<string, string[]>();
  for (const row of (ingRows as
    | { recipe_id: string; free_text: string | null; is_heading: boolean }[]
    | null) ?? []) {
    if (row.is_heading || !row.free_text) continue;
    const arr = ingredientsByRecipe.get(row.recipe_id) ?? [];
    arr.push(row.free_text);
    ingredientsByRecipe.set(row.recipe_id, arr);
  }

  const allRecipes = (
    (recipes as Pick<Recipe, "id" | "title" | "category" | "categories">[]) ?? []
  ).map((r) => ({
    id: r.id,
    title: r.title,
    categories: categoriesOf(r),
    ingredients: (ingredientsByRecipe.get(r.id) ?? []).join(" ").toLowerCase(),
  }));

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">{m.name}</h1>

      <MealEditor
        mealId={m.id}
        initialName={m.name}
        initialRecipes={rows}
        allRecipes={allRecipes}
        categoryList={categoryList}
        catalog={
          (catalog as { id: string; name: string; image_path: string | null }[]) ??
          []
        }
      />
    </div>
  );
}
