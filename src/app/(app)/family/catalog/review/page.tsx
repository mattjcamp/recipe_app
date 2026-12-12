import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentFamily } from "@/lib/family";
import { loadPickerCatalog, loadUnlinkedGroups } from "@/lib/unlinked";
import UnlinkedReview from "@/components/UnlinkedReview";

export default async function CatalogReviewPage() {
  const family = await getCurrentFamily();
  if (!family) redirect("/onboarding");

  const [groups, catalog] = await Promise.all([
    loadUnlinkedGroups(),
    loadPickerCatalog(),
  ]);
  const rows = groups.reduce((n, g) => n + g.rowIds.length, 0);

  return (
    <div>
      <Link href="/family/catalog" className="text-sm text-slate-500">
        ← Catalog
      </Link>
      <h1 className="mb-1 mt-1 text-xl font-semibold">Link recipe ingredients</h1>
      <p className="mb-4 text-sm text-slate-500">
        {groups.length === 0
          ? "Nothing to link."
          : `${groups.length} recipe wordings (${rows} ingredient lines) aren't linked to a catalog item yet, so the pantry and grocery list can't match them. Pick the item each one means, or create it. Each wording is remembered, so it links by itself in every recipe and future import.`}
      </p>
      <UnlinkedReview groups={groups} catalog={catalog} scope="family" />
    </div>
  );
}
