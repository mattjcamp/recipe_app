import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Ingredient, Location } from "@/lib/database.types";
import { getCurrentFamily } from "@/lib/family";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";
import ItemFields from "@/components/ItemFields";
import PhotoCapture from "@/components/PhotoCapture";
import { updateIngredient, setIngredientImage } from "../actions";
import DeleteIngredient from "./DeleteIngredient";
import MergeIngredient from "./MergeIngredient";
import { removeAlias } from "../linkActions";

export default async function CatalogItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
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

  const [{ data: usedIn }, { data: listRows }, { data: others }] = await Promise.all([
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
  ]);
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
  const aliases = ing.aliases ?? [];

  return (
    <div>
      <Link href="/family/catalog" className="text-sm text-slate-500">
        ← Catalog
      </Link>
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

      <form action={updateIngredient} className="flex flex-col gap-4">
        <input type="hidden" name="id" value={ing.id} />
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
        <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
          Save
        </button>
      </form>

      <section className="mt-8 border-t border-slate-200 pt-4">
        <h2 className="mb-2 text-sm font-medium text-slate-600">Also called</h2>
        {aliases.length === 0 ? (
          <p className="text-xs text-slate-500">
            No other names. Linking a recipe wording to this item adds it here.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {aliases.map((a) => (
              <li key={a}>
                <form
                  action={removeAlias}
                  className="flex items-center gap-1 rounded-full border border-slate-300 bg-white py-1 pl-3 pr-1 text-sm"
                >
                  <input type="hidden" name="id" value={ing.id} />
                  <input type="hidden" name="alias" value={a} />
                  <span>{a}</span>
                  <button
                    className="rounded-full px-1.5 text-slate-400 hover:text-red-600"
                    aria-label={`Remove ${a}`}
                    title="Stop treating this wording as this item"
                  >
                    ✕
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6">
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

      <MergeIngredient
        id={ing.id}
        name={ing.name}
        others={(others as { id: string; name: string }[]) ?? []}
      />

      <DeleteIngredient id={ing.id} />
    </div>
  );
}
