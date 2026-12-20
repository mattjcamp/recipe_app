import { createClient } from "@/lib/supabase/server";
import type { PickerItem } from "@/components/ItemPicker";
import ImportRecipe from "./ImportRecipe";

export default async function ImportRecipePage() {
  const supabase = await createClient();
  const { data: catalog } = await supabase
    .from("ingredients")
    .select("id, name, default_unit, aliases")
    .order("name", { ascending: true });

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Import a recipe</h1>
      <ImportRecipe
        catalog={
          (catalog as PickerItem[]) ?? []
        }
      />
    </div>
  );
}
