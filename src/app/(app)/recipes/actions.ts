"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import { parseRecipeFromHtml, type ParsedRecipe } from "@/lib/recipeImport";
import {
  generateRecipe,
  type ExampleRecipe,
  type GenerateResult,
} from "@/lib/recipeGenerate";
import { estimateNutrition, type NutritionResult } from "@/lib/recipeNutritionAI";

// Result of an import attempt.
//
// This is returned rather than thrown: Next.js redacts server action error
// messages in production, so a thrown Error would reach the user as a generic
// "an error occurred". `canPaste` tells the UI whether the failure is one the
// paste-the-page fallback can work around.
export type ImportResult =
  | { ok: true; recipe: ParsedRecipe }
  | { ok: false; message: string; canPaste: boolean };

// Fetch a web page and extract a recipe from it (schema.org JSON-LD, with a
// title-only fallback). Returns parsed fields for the user to review — it does
// NOT save anything.
export async function importRecipeFromUrl(rawUrl: string): Promise<ImportResult> {
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return { ok: false, message: "That doesn't look like a valid URL.", canPaste: false };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, message: "Only http(s) links are supported.", canPaste: false };
  }
  const host = u.hostname.toLowerCase();
  const blocked =
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (blocked) {
    return { ok: false, message: "That address isn't allowed.", canPaste: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let res: Response;
  try {
    res = await fetch(u.toString(), {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; FamilyRecipes/1.0; recipe import)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
  } catch {
    return {
      ok: false,
      message: "Couldn't reach that page. Check the link and try again.",
      canPaste: true,
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    // 401/403/429/451 and the Cloudflare-ish 5xx family are near-always bot
    // filtering rather than a broken link — the page loads fine in a browser,
    // so the paste fallback will work.
    const botFiltered = [401, 403, 429, 451, 503].includes(res.status);
    return {
      ok: false,
      message: botFiltered
        ? `${u.hostname} blocked the import (HTTP ${res.status}). Sites often refuse automated requests even when the page opens fine in your browser.`
        : `That page returned an error (${res.status}).`,
      canPaste: botFiltered || res.status >= 500,
    };
  }

  const ctype = res.headers.get("content-type") || "";
  if (!ctype.includes("html") && !ctype.includes("xml")) {
    return {
      ok: false,
      message: "That link doesn't point to a web page.",
      canPaste: false,
    };
  }

  const html = (await res.text()).slice(0, 3_000_000);
  return { ok: true, recipe: parseRecipeFromHtml(html, u.toString()) };
}

// Draft a recipe with Claude from a short prompt ("Chicken soup"). Gives
// Claude the family's Item Catalog, categories and two recent recipes so the
// draft follows the house style. Returns fields for review; saves nothing.
export async function generateRecipeWithAI(
  rawPrompt: string,
): Promise<GenerateResult> {
  const prompt = String(rawPrompt ?? "").trim().slice(0, 1000);
  if (!prompt) return { ok: false, message: "Type what you'd like to make." };

  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "Sign in to create recipes." };

  const supabase = await createClient();
  const [{ data: catalog }, { data: recipes }, { data: catRows }] = await Promise.all([
    supabase
      .from("ingredients")
      .select("id, name, aliases")
      .order("name", { ascending: true }),
    supabase
      .from("recipes")
      .select("id, title, category, description, instructions")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("recipe_categories").select("name").order("name"),
  ]);

  const categories = (catRows ?? []).map((c) => c.name as string);

  // Two recent recipes that have steps make good style examples.
  const picked = (recipes ?? [])
    .filter((r) => (r.instructions ?? "").trim())
    .slice(0, 2);
  let examples: ExampleRecipe[] = [];
  if (picked.length) {
    const { data: rows } = await supabase
      .from("recipe_ingredients")
      .select("recipe_id, free_text, quantity, unit, note, is_heading, sort_order")
      .in(
        "recipe_id",
        picked.map((r) => r.id),
      )
      .order("sort_order", { ascending: true });
    examples = picked.map((r) => ({
      title: r.title,
      category: r.category,
      description: r.description,
      instructions: r.instructions,
      ingredients: (rows ?? [])
        .filter((i) => i.recipe_id === r.id)
        .map((i) => ({
          free_text: i.free_text ?? "",
          quantity: i.quantity,
          unit: i.unit,
          note: i.note,
          is_heading: !!i.is_heading,
        })),
    }));
  }

  return generateRecipe(prompt, {
    catalog: (catalog ?? []) as { id: string; name: string; aliases: string[] | null }[],
    categories,
    examples,
  });
}

type IngredientRowInput = {
  ingredient_id: string | null;
  name: string;
  quantity: string;
  unit: string;
  note?: string;
  is_heading?: boolean;
  made_here?: boolean;
};

// Parse the structured ingredient rows submitted by RecipeIngredientsEditor.
function parseIngredientRows(formData: FormData, recipeId: string) {
  let rows: IngredientRowInput[] = [];
  try {
    rows = JSON.parse(String(formData.get("ingredients_json") || "[]"));
  } catch {
    rows = [];
  }
  return rows
    .filter((row) => row && row.name?.trim())
    .map((row, i) => ({
      recipe_id: recipeId,
      ingredient_id: row.is_heading || row.made_here ? null : row.ingredient_id || null,
      free_text: row.name.trim(),
      quantity: row.is_heading ? null : row.quantity?.trim() || null,
      unit: row.is_heading ? null : row.unit?.trim() || null,
      note: row.is_heading ? null : row.note?.trim() || null,
      is_heading: !!row.is_heading,
      made_here: !row.is_heading && !!row.made_here,
      sort_order: i,
    }));
}

// The category picker submits the chosen names as a JSON array. The database
// trigger trims them, matches the family's spelling and drops duplicates.
function parseCategories(formData: FormData): string[] {
  try {
    const raw = JSON.parse(String(formData.get("categories_json") || "[]"));
    if (!Array.isArray(raw)) return [];
    return raw.map((c) => String(c ?? "").trim()).filter(Boolean);
  } catch {
    return [];
  }
}

export async function createRecipe(formData: FormData) {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const title = String(formData.get("title") || "").trim();
  if (!title) redirect("/recipes/new?error=Title is required");

  // Steps are stored as a single markdown text blob.
  const steps = String(formData.get("instructions") || "");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: recipe, error } = await supabase
    .from("recipes")
    .insert({
      family_id: family.familyId,
      created_by: user?.id ?? null,
      title,
      categories: parseCategories(formData),
      instructions: steps,
      description: String(formData.get("notes") || "").trim() || null,
      source_url: String(formData.get("source_url") || "").trim() || null,
    })
    .select("id")
    .single();

  if (error || !recipe) {
    redirect(`/recipes/new?error=${encodeURIComponent(error?.message ?? "Failed")}`);
  }

  const ingredientRows = parseIngredientRows(formData, recipe.id);
  if (ingredientRows.length > 0) {
    await supabase.from("recipe_ingredients").insert(ingredientRows);
  }

  revalidatePath("/recipes");
  redirect(`/recipes/${recipe.id}`);
}

export async function updateRecipe(formData: FormData) {
  const id = String(formData.get("id") || "");
  if (!id) redirect("/recipes");

  const title = String(formData.get("title") || "").trim();
  if (!title) redirect(`/recipes/${id}/edit?error=Title is required`);

  const steps = String(formData.get("instructions") || "");

  const supabase = await createClient();

  const { error } = await supabase
    .from("recipes")
    .update({
      title,
      categories: parseCategories(formData),
      instructions: steps,
      description: String(formData.get("notes") || "").trim() || null,
    })
    .eq("id", id);

  if (error) {
    redirect(`/recipes/${id}/edit?error=${encodeURIComponent(error.message)}`);
  }

  // Replace the ingredient rows wholesale.
  await supabase.from("recipe_ingredients").delete().eq("recipe_id", id);
  const ingredientRows = parseIngredientRows(formData, id);
  if (ingredientRows.length > 0) {
    await supabase.from("recipe_ingredients").insert(ingredientRows);
  }

  revalidatePath(`/recipes/${id}`);
  revalidatePath("/recipes");
  redirect(`/recipes/${id}`);
}

export async function deleteRecipe(formData: FormData) {
  const id = String(formData.get("id") || "");
  if (!id) redirect("/recipes");

  const supabase = await createClient();

  // Child rows (ingredients, meal links, plan entries) cascade on delete;
  // food_logs.recipe_id is set null. So removing the recipe row is enough.
  const { error } = await supabase.from("recipes").delete().eq("id", id);

  if (error) {
    redirect(`/recipes/${id}/edit?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath("/recipes");
  redirect("/recipes");
}

// Update a single recipe ingredient from its dedicated detail screen.
// Mirrors the per-item edit flow used by grocery/pantry items.
export async function updateRecipeIngredient(formData: FormData) {
  const recipeId = String(formData.get("recipe_id") || "");
  const id = String(formData.get("id") || "");
  if (!recipeId || !id) redirect("/recipes");

  const supabase = await createClient();
  const { error } = await supabase
    .from("recipe_ingredients")
    .update({
      quantity: String(formData.get("quantity") || "").trim() || null,
      unit: String(formData.get("unit") || "").trim() || null,
      note: String(formData.get("notes") || "").trim() || null,
      made_here: formData.get("made_here") === "on",
    })
    .eq("id", id)
    .eq("recipe_id", recipeId);

  if (error) {
    redirect(
      `/recipes/${recipeId}/ingredients/${id}?error=${encodeURIComponent(error.message)}`,
    );
  }

  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath(`/recipes/${recipeId}/edit`);
  redirect(`/recipes/${recipeId}/edit`);
}

// Delete a single recipe ingredient from its detail screen.
export async function deleteRecipeIngredient(formData: FormData) {
  const recipeId = String(formData.get("recipe_id") || "");
  const id = String(formData.get("id") || "");
  if (!recipeId || !id) redirect("/recipes");

  const supabase = await createClient();
  const { error } = await supabase
    .from("recipe_ingredients")
    .delete()
    .eq("id", id)
    .eq("recipe_id", recipeId);

  if (error) {
    redirect(
      `/recipes/${recipeId}/ingredients/${id}?error=${encodeURIComponent(error.message)}`,
    );
  }

  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath(`/recipes/${recipeId}/edit`);
  redirect(`/recipes/${recipeId}/edit`);
}

// Publish a recipe as a public web page (assigns slugs on first publish).
// Returns the family + recipe slugs so the caller can build the public URL.
export async function publishRecipe(
  recipeId: string,
): Promise<{ familySlug: string; recipeSlug: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("publish_recipe", {
    p_recipe_id: recipeId,
    p_published: true,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as {
    family_slug: string;
    recipe_slug: string;
  };
  revalidatePath(`/recipes/${recipeId}`);
  return { familySlug: row.family_slug, recipeSlug: row.recipe_slug };
}

// Stop sharing a recipe publicly (keeps the slug so re-sharing reuses the URL).
export async function unpublishRecipe(recipeId: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("publish_recipe", {
    p_recipe_id: recipeId,
    p_published: false,
  });
  if (error) throw new Error(error.message);
  revalidatePath(`/recipes/${recipeId}`);
}

// Persist the storage path of an uploaded recipe photo.
export async function setRecipeImage(recipeId: string, path: string | null) {
  const supabase = await createClient();
  await supabase.from("recipes").update({ image_url: path }).eq("id", recipeId);
  revalidatePath(`/recipes/${recipeId}`);
  revalidatePath("/recipes");
}

// ---- the family's category list ---------------------------------------------
// Called from CategoryPicker. Returned rather than thrown, for the same reason
// as ImportResult above.

export type CategoryResult =
  | { ok: true; category: { id: string; name: string; pinned: boolean } }
  | { ok: false; message: string };

export async function addRecipeCategory(rawName: string): Promise<CategoryResult> {
  const name = String(rawName ?? "").trim().slice(0, 60);
  if (!name) return { ok: false, message: "Type a name for the category." };
  const family = await getCurrentFamily();
  if (!family) return { ok: false, message: "Sign in to add categories." };

  const supabase = await createClient();
  // Same name in another case already there? Use that one.
  const { data: existing } = await supabase
    .from("recipe_categories")
    .select("id, name, pinned")
    .eq("family_id", family.familyId)
    .ilike("name", name.replace(/[\\%_]/g, (m) => "\\" + m))
    .maybeSingle();
  if (existing) return { ok: true, category: existing };

  const { data, error } = await supabase
    .from("recipe_categories")
    .insert({ family_id: family.familyId, name })
    .select("id, name, pinned")
    .single();
  if (error || !data) return { ok: false, message: error?.message ?? "Couldn't add it." };
  revalidatePath("/recipes");
  return { ok: true, category: data };
}

export async function setRecipeCategoryPinned(
  id: string,
  pinned: boolean,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("recipe_categories")
    .update({ pinned })
    .eq("id", id);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/recipes");
  return { ok: true };
}

// Removes the category from the list and from every recipe that had it.
export async function deleteRecipeCategory(
  id: string,
): Promise<{ ok: boolean; message?: string }> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_recipe_category", { p_id: id });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/recipes", "layout");
  return { ok: true };
}

// Estimate a recipe's calories and macros with Claude and save the result on
// the recipe (recipes.nutrition), so it shows on the detail screen without
// calling the API again. Returned rather than thrown so the message survives
// Next.js's production error redaction.
export async function calculateRecipeNutrition(
  recipeId: string,
): Promise<NutritionResult> {
  const id = String(recipeId ?? "");
  if (!id) return { ok: false, message: "Recipe not found." };

  const supabase = await createClient();
  const [{ data: recipe }, { data: ings, error: ingError }] = await Promise.all([
    supabase
      .from("recipes")
      .select("id, title, description, instructions")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("recipe_ingredients")
      .select("free_text, quantity, unit, note, is_heading, sort_order")
      .eq("recipe_id", id)
      .order("sort_order", { ascending: true }),
  ]);
  if (!recipe) return { ok: false, message: "Recipe not found." };
  if (ingError) return { ok: false, message: "Couldn't load the ingredients. Try again." };

  const result = await estimateNutrition({
    title: recipe.title,
    notes: recipe.description,
    instructions: recipe.instructions ?? "",
    ingredients: (ings ?? []).map((i) => ({
      free_text: i.free_text,
      quantity: i.quantity,
      unit: i.unit,
      note: i.note,
      is_heading: !!i.is_heading,
    })),
  });
  if (!result.ok) return result;

  const { error } = await supabase
    .from("recipes")
    .update({ nutrition: result.nutrition })
    .eq("id", id);
  if (error) {
    console.error("Saving nutrition failed", error.message);
    return {
      ok: false,
      message: /nutrition/.test(error.message)
        ? "The database isn't ready for nutrition yet: run supabase/recipe_nutrition.sql in Supabase."
        : `Couldn't save the nutrition: ${error.message}`,
    };
  }

  revalidatePath(`/recipes/${id}`);
  return result;
}
