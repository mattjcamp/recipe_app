import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadPickerCatalog, loadUnlinkedGroups } from "@/lib/unlinked";
import UnlinkedReview from "@/components/UnlinkedReview";

export default async function RecipeLinkPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: recipe } = await supabase
    .from("recipes")
    .select("id, title")
    .eq("id", id)
    .maybeSingle();
  if (!recipe) notFound();

  const [groups, catalog] = await Promise.all([
    loadUnlinkedGroups(id),
    loadPickerCatalog(),
  ]);

  return (
    <div>
      <Link href={`/recipes/${id}`} className="text-sm text-slate-500">
        ← Back to {recipe.title}
      </Link>
      <h1 className="mb-1 mt-1 text-xl font-semibold">Link ingredients</h1>
      <p className="mb-4 text-sm text-slate-500">
        Match each ingredient to the item in your catalog so the pantry and
        grocery list treat it as the same thing.
      </p>
      <UnlinkedReview groups={groups} catalog={catalog} scope="recipe" />
    </div>
  );
}
