// Shared recipe-ingredient form fields used by the ingredient detail screen.
// The item itself (name, photo, notes, location) comes from the Item Catalog,
// so a recipe line only edits what belongs to this recipe: quantity (free text
// to allow fractions like "1/2"), unit, and a recipe-specific note. Renders inputs only — the parent
// supplies the <form>, hidden ids, and submit button.
export type RecipeItemFieldDefaults = {
  made_here?: boolean;
  quantity: string | null;
  unit: string | null;
  notes: string | null;
};

export default function RecipeItemFields({
  defaults,
}: {
  defaults: RecipeItemFieldDefaults;
}) {
  return (
    <>

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-600">Quantity</span>
          <input
            name="quantity"
            defaultValue={defaults.quantity ?? ""}
            placeholder="e.g. 1/2"
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-600">Unit</span>
          <input
            name="unit"
            defaultValue={defaults.unit ?? ""}
            placeholder="e.g. cup"
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-600">
          Note for this recipe
        </span>
        <textarea
          name="notes"
          rows={4}
          defaultValue={defaults.notes ?? ""}
          placeholder="e.g. melted and slightly cooled"
          className="rounded-lg border border-slate-300 px-3 py-2"
        />
        <span className="text-xs text-slate-400">
          Shows only in this recipe. The item&apos;s general note (brands,
          substitutions) lives in the Item Catalog and appears on lists and the
          pantry.
        </span>
      </label>

      <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-3 py-3">
        <input
          type="checkbox"
          name="made_here"
          defaultChecked={!!defaults.made_here}
          className="mt-1 h-5 w-5 accent-emerald-600"
        />
        <span>
          <span className="block text-sm font-medium text-slate-700">
            Made in this recipe
          </span>
          <span className="block text-xs text-slate-400">
            Made in an earlier step, like a levain or a roux. It isn&apos;t
            bought, isn&apos;t in the Item Catalog, and is never added to the
            grocery list.
          </span>
        </span>
      </label>
    </>
  );
}
