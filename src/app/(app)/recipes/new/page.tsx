import { createClient } from "@/lib/supabase/server";
import type { PickerItem } from "@/components/ItemPicker";
import { aiRecipesConfigured } from "@/lib/recipeGenerate";
import { fetchCategoryList } from "@/lib/recipeCategories";
import NewRecipe from "./NewRecipe";

// "Create with AI" waits on Claude, which can take longer than the default
// function timeout.
export const maxDuration = 120;

export default async function NewRecipePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const [{ data: catalog }, categoryList] = await Promise.all([
    supabase
      .from("ingredients")
      .select("id, name, default_unit, aliases")
      .order("name", { ascending: true }),
    fetchCategoryList(supabase),
  ]);

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">New recipe</h1>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <NewRecipe
        categoryList={categoryList}
        catalog={(catalog as PickerItem[]) ?? []}
        aiEnabled={aiRecipesConfigured()}
      />
    </div>
  );
}
