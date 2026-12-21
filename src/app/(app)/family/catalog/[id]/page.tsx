import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Ingredient, Location } from "@/lib/database.types";
import { getCurrentFamily } from "@/lib/family";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";
import { safeReturnPath } from "@/lib/catalogLink";
import ItemFields from "@/components/ItemFields";
import PhotoCapture from "@/components/PhotoCapture";
import { updateIngredient, setIngredientImage } from "../actions";
import DeleteIngredient from "./DeleteIngredient";
import MergeIngredient from "./MergeIngredient";
import { forgetMergedName } from "../linkActions";
import ItemPrices from "./ItemPrices";
import type { PriceEntry } from "@/lib/unitPrice";

export default async function CatalogItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; from?: string }>;
}) {
  const { id } = await params;
  const { error, from: fromParam } = await searchParams;
  // Where saving returns to: the recipe, list or pantry item we came from.
  const from = safeReturnPath(fromParam);
  const supabase = await createClient();

  const { data: ingredient } = await supabase
    .from("ingredients")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!ingredient) notFound();
  const ing = ingredient as Ingredient;

  const family = await getCurrentFamily();
  let photoUrl: string | null = null;
  if (ing.image_path) {
    const { data } = await supabase.storage
      .from(PHOTO_BUCKET)
      .createSignedUrl(ing.image_path, SIGNED_URL_TTL);
    photoUrl = data?.signedUrl ?? null;
  }

  const { data: locData } = await supabase
    .from("locations")
    .select("*")
    .order("created_at", { ascending: true });
  const locations = (locData as Location[]) ?? [];

  const { data: recipeRows } = await supabase
    .from("recipes")
    .select("id, title")
    .order("title", { ascending: true });
  const recipeList = (recipeRows as { id: string; title: string }[]) ?? [];
  const madeFrom = recipeList.find((r) => r.id === ing.recipe_id) ?? null;

  const [
    { data: usedIn },
    { data: listRows },
    { data: others },
    { data: priceRows },
    { data: storeRows },
  ] = await Promise.all([
    supabase
      .from("recipe_ingredients")
      .select("recipe_id, recipes!inner(id, title)")
      .eq("ingredient_id", ing.id),
    supabase
      .from("grocery_list_items")
      .select("id, grocery_lists!inner(kind)")
      .eq("ingredient_id", ing.id),
    supabase
      .from("ingredients")
      .select("id, name")
      .neq("id", ing.id)
      .order("name", { ascending: true }),
    // Price log (empty until supabase/item_prices.sql is applied).
    supabase
      .from("item_prices")
      .select("id, store, price, size, unit, seen_on, notes, created_at")
      .eq("ingredient_id", ing.id),
    // Stores the family has priced anything at, to suggest in the form.
    supabase
      .from("item_prices")
      .select("store, seen_on")
      .order("seen_on", { ascending: false })
      .limit(500),
  ]);
  const knownStores: string[] = [];
  const storeKeys = new Set<string>();
  for (const r of (storeRows as { store: string }[]) ?? []) {
    const k = r.store.trim().toLowerCase();
    if (!storeKeys.has(k)) {
      storeKeys.add(k);
      knownStores.push(r.store);
    }
  }
  type RecipeRef = { id: string; title: string };
  const recipes = new Map<string, RecipeRef>();
  for (const r of (usedIn as { recipes: RecipeRef | RecipeRef[] }[]) ?? []) {
    const rec = Array.isArray(r.recipes) ? r.recipes[0] : r.recipes;
    if (rec) recipes.set(rec.id, rec);
  }
  const kinds = ((listRows as { grocery_lists: { kind: string } | { kind: string }[] }[]) ?? []).map(
    (r) => (Array.isArray(r.grocery_lists) ? r.grocery_lists[0]?.kind : r.grocery_lists?.kind),
  );
  const inPantry = kinds.filter((k) => k === "pantry").length;
  const onLists = kinds.filter((k) => k === "grocery").length;
  const mergedNames = ing.aliases ?? [];

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Catalog item</h1>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {family && (
        <div className="mb-5">
          <PhotoCapture
            familyId={family.familyId}
            scope="catalog"
            ownerId={ing.id}
            initialUrl={photoUrl}
            persist={setIngredientImage.bind(null, ing.id)}
          />
        </div>
      )}

      {madeFrom && (
        <Link
          href={`/recipes/${madeFrom.id}`}
          className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 hover:border-emerald-300"
        >
          <span className="min-w-0">
            <span className="block text-xs text-slate-500">Made from recipe</span>
            <span className="block truncate font-medium">📖 {madeFrom.title}</span>
          </span>
          <span className="text-slate-300">›</span>
        </Link>
      )}

      <form action={updateIngredient} className="flex flex-col gap-4">
        <input type="hidden" name="id" value={ing.id} />
        {from && <input type="hidden" name="from" value={from} />}
        <ItemFields
          defaults={{
            name: ing.name,
            quantity: ing.quantity,
            unit: ing.default_unit,
            location_id: ing.location_id,
            notes: ing.notes,
          }}
          locations={locations}
          hideAmount
        />
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-600">Made from a recipe</span>
          <select
            name="recipe_id"
            defaultValue={ing.recipe_id ?? ""}
            className="rounded-lg border border-slate-300 px-3 py-2"
          >
            <option value="">— No, it&apos;s bought —</option>
            {recipeList.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-400">
            Homemade items aren&apos;t added to the grocery list from the meal plan.
          </span>
        </label>
        <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
          Save
        </button>
      </form>

      {!ing.recipe_id && (
        <ItemPrices
          ingredientId={ing.id}
          itemName={ing.name}
          entries={(priceRows as PriceEntry[]) ?? []}
          knownStores={knownStores}
          defaultUnit={ing.default_unit}
        />
      )}

      <section className="mt-8 border-t border-slate-200 pt-4">
        <h2 className="mb-2 text-sm font-medium text-slate-600">Used in</h2>
        <p className="mb-1 text-xs text-slate-500">
          {inPantry > 0 ? "In the pantry" : "Not in the pantry"}
          {onLists > 0 && ` · on ${onLists === 1 ? "a grocery list" : `${onLists} grocery list entries`}`}
        </p>
        {recipes.size === 0 ? (
          <p className="text-xs text-slate-500">No recipes.</p>
        ) : (
          <ul className="flex flex-col gap-0.5 text-sm">
            {[...recipes.values()]
              .sort((a, b) => a.title.localeCompare(b.title))
              .map((r) => (
                <li key={r.id}>
                  <Link href={`/recipes/${r.id}`} className="text-emerald-700 hover:underline">
                    {r.title}
                  </Link>
                </li>
              ))}
          </ul>
        )}
      </section>

      {mergedNames.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-1 text-sm font-medium text-slate-600">Merged in</h2>
          <p className="mb-2 text-xs text-slate-500">
            These were merged into this item. Anything typed with these names links here
            automatically.
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {mergedNames.map((n) => (
              <li key={n}>
                <form
                  action={forgetMergedName}
                  className="flex items-center gap-1 rounded-full border border-slate-300 bg-white py-1 pl-3 pr-1 text-sm"
                >
                  <input type="hidden" name="id" value={ing.id} />
                  <input type="hidden" name="name" value={n} />
                  <span>{n}</span>
                  <button
                    className="rounded-full px-1.5 text-slate-400 hover:text-red-600"
                    aria-label={`Stop linking ${n} here`}
                    title="Stop linking this name to this item"
                  >
                    ✕
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <MergeIngredient
        id={ing.id}
        name={ing.name}
        others={(others as { id: string; name: string }[]) ?? []}
      />

      <DeleteIngredient id={ing.id} />
    </div>
  );
}
