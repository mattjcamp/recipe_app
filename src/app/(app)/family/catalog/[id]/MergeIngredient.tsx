"use client";

import { useState } from "react";
import { mergeIngredientForm } from "../linkActions";

// Fold this (duplicate) item into another catalog item.
export default function MergeIngredient({
  id,
  name,
  others,
}: {
  id: string;
  name: string;
  others: { id: string; name: string }[];
}) {
  const [into, setInto] = useState("");
  const target = others.find((o) => o.id === into);
  return (
    <form
      action={mergeIngredientForm}
      onSubmit={(e) => {
        if (
          !target ||
          !confirm(
            `Merge "${name}" into "${target.name}"? Every recipe, pantry and list entry for "${name}" will point at "${target.name}", and anything typed as "${name}" later will link to "${target.name}" automatically.`,
          )
        )
          e.preventDefault();
      }}
      className="mt-8 border-t border-slate-200 pt-4"
    >
      <input type="hidden" name="id" value={id} />
      <p className="mb-1 text-sm font-medium text-slate-600">Duplicate?</p>
      <p className="mb-2 text-xs text-slate-500">
        Merge this item into the one it duplicates.
      </p>
      <div className="flex gap-2">
        <select
          name="into"
          value={into}
          onChange={(e) => setInto(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2"
        >
          <option value="">Merge into…</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <button
          disabled={!into}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          Merge
        </button>
      </div>
    </form>
  );
}
