"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import ItemPicker, { type PickChoice, type PickerItem } from "./ItemPicker";
import { linkWording } from "@/app/(app)/family/catalog/linkActions";
import { splitMeasure } from "@/lib/measure";

export type UnlinkedGroup = {
  key: string; // itemKey of the wording
  text: string; // a representative spelling
  rowIds: string[]; // recipe_ingredients rows with this wording
  recipes: { id: string; title: string }[];
  amountInText: boolean; // some line has no quantity/unit of its own
};

const PAGE = 20;

// Work through recipe wordings that aren't linked to a catalog item yet.
// family scope: each wording is linked everywhere it appears and remembered
//   as an alias, so it never needs linking again.
// recipe scope: the same by default, with an opt-out to change just this recipe.
export default function UnlinkedReview({
  groups,
  catalog: initialCatalog,
  scope,
}: {
  groups: UnlinkedGroup[];
  catalog: PickerItem[];
  scope: "family" | "recipe";
}) {
  const router = useRouter();
  // key → what it was linked to (kept locally: a refresh drops linked groups)
  const [done, setDone] = useState<Record<string, { text: string; name: string }>>({});
  const [catalog, setCatalog] = useState(initialCatalog);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [thisOnly, setThisOnly] = useState<Record<string, boolean>>({});

  // Merge newly created items into the local catalog; the server refresh
  // brings the authoritative list.
  const allCatalog = useMemo(() => {
    const ids = new Set(catalog.map((c) => c.id));
    return [...catalog, ...initialCatalog.filter((c) => !ids.has(c.id))];
  }, [catalog, initialCatalog]);

  const pending = groups.filter((g) => !done[g.key]);
  const finished = Object.entries(done);

  async function pick(g: UnlinkedGroup, choice: PickChoice) {
    setBusyKey(g.key);
    setError(null);
    const res = await linkWording({
      text: g.text,
      rowIds: g.rowIds,
      applyAll: !thisOnly[g.key],
      ...choice,
    });
    setBusyKey(null);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setDone((d) => ({ ...d, [g.key]: { text: g.text, name: res.item.name } }));
    setCatalog((c) =>
      c.some((i) => i.id === res.item.id)
        ? c.map((i) => (i.id === res.item.id ? res.item : i))
        : [...c, res.item],
    );
    // A new item or alias can link other wordings too; refetch quietly.
    router.refresh();
  }

  if (groups.length === 0 && finished.length === 0) {
    return (
      <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
        ✓ Every ingredient is linked to a catalog item.
      </p>
    );
  }

  return (
    <div>
      {error && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {pending.length === 0 && (
        <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
          ✓ All done.
        </p>
      )}

      <ul className="flex flex-col gap-3">
        {pending.slice(0, shown).map((g) => (
          <li
            key={g.key}
            className="rounded-lg border border-amber-200 bg-white px-3 py-3"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">
                  <span className="mr-1 text-amber-500">⚠</span>
                  {g.text}
                </p>
                {scope === "family" && (
                  <p className="mt-0.5 text-xs text-slate-500">
                    {g.recipes.length === 1 ? "In " : `In ${g.recipes.length} recipes: `}
                    {g.recipes.slice(0, 3).map((r, i) => (
                      <span key={r.id}>
                        {i > 0 && ", "}
                        <Link href={`/recipes/${r.id}`} className="hover:underline">
                          {r.title}
                        </Link>
                      </span>
                    ))}
                    {g.recipes.length > 3 && `, +${g.recipes.length - 3} more`}
                  </p>
                )}
              </div>
            </div>
            {(() => {
              const split = g.amountInText ? splitMeasure(g.text) : null;
              if (!split) return null;
              return (
                <p className="mb-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
                  Linking keeps the amount{" "}
                  <span className="font-medium">
                    {[split.quantity, split.unit].filter(Boolean).join(" ")}
                  </span>
                  {split.extra.length > 0 && (
                    <>
                      {" "}and the note{" "}
                      <span className="font-medium">{split.extra.join("; ")}</span>
                    </>
                  )}{" "}
                  on the recipe line.
                </p>
              );
            })()}
            <ItemPicker
              text={g.text}
              catalog={allCatalog}
              busy={busyKey === g.key}
              onPick={(c) => pick(g, c)}
            />
            {scope === "recipe" && (
              <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                <input
                  type="checkbox"
                  checked={!!thisOnly[g.key]}
                  onChange={(e) =>
                    setThisOnly((t) => ({ ...t, [g.key]: e.target.checked }))
                  }
                />
                Only in this recipe (don&apos;t remember “{g.text}” for other recipes)
              </label>
            )}
          </li>
        ))}
      </ul>

      {pending.length > shown && (
        <button
          type="button"
          onClick={() => setShown((s) => s + PAGE)}
          className="mt-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
        >
          Show more ({pending.length - shown} left)
        </button>
      )}

      {finished.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-1 text-sm font-semibold text-slate-500">Linked</h2>
          <ul className="flex flex-col gap-1 text-sm text-slate-600">
            {finished.map(([key, d]) => (
              <li key={key}>
                ✓ {d.text} <span className="text-slate-400">→</span>{" "}
                <span className="font-medium">{d.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
