import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Recipe, RecipeIngredient } from "@/lib/database.types";
import type { PickerItem } from "@/components/ItemPicker";
import RecipeForm from "@/components/RecipeForm";
import type { RecipeIngredientRow } from "@/components/RecipeIngredientsEditor";
import { updateRecipe } from "../../actions";
import { categoriesOf, fetchCategoryList } from "@/lib/recipeCategories";
import DeleteRecipe from "./DeleteRecipe";

export default async function EditRecipePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const supabase = await createClient();

  const { data: recipe } = await supabase
    .from("recipes")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!recipe) notFound();
  const r = recipe as Recipe;

  const [{ data: ingData }, { data: catalog }, categoryList] = await Promise.all([
    supabase
      .from("recipe_ingredients")
      .select("*")
      .eq("recipe_id", id)
      .order("sort_order", { ascending: true }),
    supabase
      .from("ingredients")
      .select("id, name, default_unit, aliases")
      .order("name", { ascending: true }),
    fetchCategoryList(supabase),
  ]);

  const ingredientRows: RecipeIngredientRow[] = (
    (ingData as RecipeIngredient[]) ?? []
  ).map((ing) => ({
    id: ing.id,
    ingredient_id: ing.ingredient_id,
    name: ing.free_text ?? "",
    quantity: ing.quantity != null ? String(ing.quantity) : "",
    unit: ing.unit ?? "",
    note: ing.note ?? undefined,
    is_heading: ing.is_heading,
    made_here: ing.made_here,
  }));

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Edit recipe</h1>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <form action={updateRecipe} className="flex flex-col gap-3">
        <input type="hidden" name="id" value={r.id} />
        <RecipeForm
          recipeId={r.id}
          categoryList={categoryList}
          defaults={{
            title: r.title,
            categories: categoriesOf(r),
            instructions: r.instructions ?? "",
            notes: r.description ?? "",
          }}
          ingredientRows={ingredientRows}
          catalog={
            (catalog as PickerItem[]) ??
            []
          }
        />
        <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
          Save changes
        </button>
      </form>

      <DeleteRecipe id={r.id} />
    </div>
  );
}
