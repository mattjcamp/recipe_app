import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentFamily } from "@/lib/family";
import type { Ingredient, Location } from "@/lib/database.types";
import CatalogManager from "./CatalogManager";

export default async function CatalogPage() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const supabase = await createClient();
  const [{ data }, { count: unlinked }, { data: locData }] = await Promise.all([
    supabase.from("ingredients").select("*").order("name", { ascending: true }),
    supabase
      .from("recipe_ingredients")
      .select("id", { count: "exact", head: true })
      .is("ingredient_id", null)
      .eq("is_heading", false)
      .eq("made_here", false),
    supabase.from("locations").select("*"),
  ]);
  const locations: Record<string, Location> = {};
  for (const l of (locData as Location[]) ?? []) locations[l.id] = l;

  return (
    <div>
      <h1 className="mb-1 mt-1 text-xl font-semibold">Item catalog</h1>
      <p className="mb-4 text-sm text-slate-500">
        The one list of items shared by recipes, the pantry, and grocery lists.
        Each thing exists once here; every recipe line, pantry item, and list
        item points at it.
      </p>
      {(unlinked ?? 0) > 0 && (
        <Link
          href="/family/catalog/review"
          className="mb-4 block rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-800 hover:border-amber-300"
        >
          ⚠ {unlinked} recipe ingredient{unlinked === 1 ? " isn't" : "s aren't"} linked
          to a catalog item. <span className="font-medium underline">Review and link →</span>
        </Link>
      )}
      <CatalogManager
        initial={(data as Ingredient[]) ?? []}
        familyId={family.familyId}
        locations={locations}
      />
    </div>
  );
}
