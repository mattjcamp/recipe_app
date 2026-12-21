import { createClient } from "@/lib/supabase/server";
import type { PickerItem } from "@/components/ItemPicker";
import { fetchCategoryList } from "@/lib/recipeCategories";
import ImportRecipe from "./ImportRecipe";

export default async function ImportRecipePage() {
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
      <h1 className="mb-4 mt-1 text-xl font-semibold">Import a recipe</h1>
      <ImportRecipe
        categoryList={categoryList}
        catalog={
          (catalog as PickerItem[]) ?? []
        }
      />
    </div>
  );
}
