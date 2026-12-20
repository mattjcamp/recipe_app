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

  return (
    <div>
      <h1 className="mb-4 mt-1 text-xl font-semibold">Link recipe ingredients</h1>
      {groups.length === 0 && (
        <p className="mb-4 text-sm text-slate-500">Nothing to link.</p>
      )}
      <UnlinkedReview groups={groups} catalog={catalog} scope="family" />
    </div>
  );
}
