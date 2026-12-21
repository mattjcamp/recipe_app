"use client";

import { useEffect, useState, useTransition } from "react";
import {
  addRecipeCategory,
  deleteRecipeCategory,
  setRecipeCategoryPinned,
} from "@/app/(app)/recipes/actions";
import {
  cacheCategoryList,
  sortCategoryList,
  type CategoryInfo,
} from "@/lib/recipeCategories";

// Pick a recipe's categories from the family's list, and manage that list:
// add a category, pin it (pinned categories list first everywhere), or remove
// it (which takes it off every recipe).
//
// With `name`, the picked names are submitted as a JSON array in a hidden
// input of that name. Without it, the picker is just the manager (the Recipes
// tab uses it that way).
export default function CategoryPicker({
  list: initialList,
  selected: initialSelected = [],
  name,
  startManaging = false,
  onListChange,
}: {
  list: CategoryInfo[];
  selected?: string[];
  name?: string;
  startManaging?: boolean;
  onListChange?: (list: CategoryInfo[]) => void;
}) {
  const picking = !!name;
  const [list, setList] = useState(() => sortCategoryList(initialList));
  const [selected, setSelected] = useState<string[]>(() =>
    matchSpelling(initialSelected, initialList),
  );
  const [managing, setManaging] = useState(startManaging || !picking);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();

  // A newer list from the parent (e.g. after the Recipes tab refreshes).
  useEffect(() => {
    setList(sortCategoryList(initialList));
  }, [initialList]);

  function commit(next: CategoryInfo[]) {
    const sorted = sortCategoryList(next);
    setList(sorted);
    cacheCategoryList(sorted);
    onListChange?.(sorted);
  }

  const isSelected = (n: string) =>
    selected.some((s) => s.toLowerCase() === n.toLowerCase());

  function toggle(n: string) {
    setSelected((cur) =>
      isSelected(n)
        ? cur.filter((s) => s.toLowerCase() !== n.toLowerCase())
        : [...cur, n],
    );
  }

  function add() {
    const n = draft.trim();
    if (!n) return;
    setError(null);
    startTransition(async () => {
      const res = await addRecipeCategory(n);
      if (!res.ok) {
        // Offline or refused: still let the recipe use it. Saving the recipe
        // adds the name to the family list.
        if (picking) {
          if (!isSelected(n)) setSelected((cur) => [...cur, n]);
          setDraft("");
        } else {
          setError(res.message);
        }
        return;
      }
      const c = res.category;
      if (!list.some((x) => x.id === c.id)) commit([...list, c]);
      if (picking && !isSelected(c.name)) setSelected((cur) => [...cur, c.name]);
      setDraft("");
    });
  }

  function togglePin(c: CategoryInfo) {
    setError(null);
    const next = !c.pinned;
    commit(list.map((x) => (x.id === c.id ? { ...x, pinned: next } : x)));
    startTransition(async () => {
      const res = await setRecipeCategoryPinned(c.id, next);
      if (!res.ok) {
        setError(res.message ?? "Couldn't change the pin.");
        commit(list.map((x) => (x.id === c.id ? { ...x, pinned: !next } : x)));
      }
    });
  }

  function remove(c: CategoryInfo) {
    if (
      !window.confirm(
        `Remove the “${c.name}” category? It will be taken off every recipe that has it. The recipes themselves stay.`,
      )
    )
      return;
    setError(null);
    startTransition(async () => {
      const res = await deleteRecipeCategory(c.id);
      if (!res.ok) {
        setError(res.message ?? "Couldn't remove it.");
        return;
      }
      commit(list.filter((x) => x.id !== c.id));
      setSelected((cur) =>
        cur.filter((s) => s.toLowerCase() !== c.name.toLowerCase()),
      );
    });
  }

  // Picked names that aren't on the family list yet (typed while offline).
  const extra = selected.filter(
    (s) => !list.some((c) => c.name.toLowerCase() === s.toLowerCase()),
  );

  return (
    <div className="rounded-lg border border-slate-300 p-3">
      {picking && (
        <input type="hidden" name={name} value={JSON.stringify(selected)} />
      )}
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-slate-600">
          Categories
          {picking && selected.length > 0 && (
            <span className="font-normal text-slate-400">
              {" "}
              · {selected.length} picked
            </span>
          )}
        </span>
        {picking && (
          <button
            type="button"
            onClick={() => setManaging((m) => !m)}
            className="text-xs font-medium text-emerald-700 hover:underline"
          >
            {managing ? "Done" : "Edit list"}
          </button>
        )}
      </div>

      {managing ? (
        <ul className="mb-2 divide-y divide-slate-100">
          {list.length === 0 && (
            <li className="py-2 text-sm text-slate-400">No categories yet.</li>
          )}
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-1.5">
              {picking ? (
                <label className="flex flex-1 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={isSelected(c.name)}
                    onChange={() => toggle(c.name)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                  {c.name}
                </label>
              ) : (
                <span className="flex-1 text-sm">{c.name}</span>
              )}
              <button
                type="button"
                onClick={() => togglePin(c)}
                disabled={busy}
                aria-label={c.pinned ? `Unpin ${c.name}` : `Pin ${c.name}`}
                title={c.pinned ? "Unpin" : "Pin so it lists first"}
                className={`px-2 text-base ${
                  c.pinned ? "" : "opacity-25 grayscale hover:opacity-60"
                }`}
              >
                📌
              </button>
              <button
                type="button"
                onClick={() => remove(c)}
                disabled={busy}
                aria-label={`Remove ${c.name}`}
                title="Remove category"
                className="px-2 text-sm text-slate-400 hover:text-red-600"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="mb-2 flex flex-wrap gap-2">
          {[...list.map((c) => c.name), ...extra].map((n) => {
            const on = isSelected(n);
            const pinned = list.some(
              (c) => c.pinned && c.name.toLowerCase() === n.toLowerCase(),
            );
            return (
              <button
                key={n}
                type="button"
                onClick={() => toggle(n)}
                aria-pressed={on}
                className={`rounded-full border px-3 py-1 text-sm ${
                  on
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:border-emerald-400"
                }`}
              >
                {on ? "✓ " : ""}
                {pinned ? "📌 " : ""}
                {n}
              </button>
            );
          })}
          {list.length === 0 && extra.length === 0 && (
            <span className="text-sm text-slate-400">
              No categories yet. Add one below.
            </span>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="New category (e.g. Dinner)"
          maxLength={60}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          onClick={add}
          disabled={busy || !draft.trim()}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Add
        </button>
      </div>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

// Use the family's spelling for names that match one on the list.
function matchSpelling(names: string[], list: CategoryInfo[]): string[] {
  const out: string[] = [];
  for (const raw of names) {
    const n = raw.trim();
    if (!n) continue;
    const hit = list.find((c) => c.name.toLowerCase() === n.toLowerCase());
    const name = hit?.name ?? n;
    if (!out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}
