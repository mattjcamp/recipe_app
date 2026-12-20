"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { catalogItemHref, safeReturnPath } from "@/lib/catalogLink";

export async function updateIngredient(formData: FormData) {
  const id = String(formData.get("id"));
  if (!id) return;

  const from = safeReturnPath(formData.get("from"));
  const here = catalogItemHref(id, from);
  const sep = here.includes("?") ? "&" : "?";

  const name = String(formData.get("name") || "").trim();
  if (!name) redirect(`${here}${sep}error=Name is required`);

  const supabase = await createClient();
  const { error } = await supabase
    .from("ingredients")
    .update({
      name,
      location_id: String(formData.get("location_id") || "") || null,
      notes: String(formData.get("notes") || "").trim() || null,
      recipe_id: String(formData.get("recipe_id") || "") || null,
    })
    .eq("id", id);

  if (error) {
    const msg =
      error.code === "23505" ? "That name is already in the catalog." : error.message;
    redirect(`${here}${sep}error=${encodeURIComponent(msg)}`);
  }

  revalidatePath("/family/catalog", "layout");
  if (from) revalidatePath(from.split("?")[0]);
  // Back to the recipe, list or pantry item we came from; else the catalog.
  redirect(from ?? "/family/catalog");
}

export async function setIngredientImage(id: string, path: string | null) {
  const supabase = await createClient();
  await supabase.from("ingredients").update({ image_path: path }).eq("id", id);
  revalidatePath(`/family/catalog/${id}`);
  revalidatePath("/family/catalog");
}

export async function deleteIngredientForm(formData: FormData) {
  const id = String(formData.get("id"));
  if (!id) return;
  const supabase = await createClient();
  await supabase.from("ingredients").delete().eq("id", id);
  revalidatePath("/family/catalog");
  redirect("/family/catalog");
}
