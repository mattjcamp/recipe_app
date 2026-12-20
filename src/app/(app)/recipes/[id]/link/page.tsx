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
      <h1 className="mb-4 mt-1 text-xl font-semibold">Link ingredients</h1>
      <UnlinkedReview groups={groups} catalog={catalog} scope="recipe" />
    </div>
  );
}
