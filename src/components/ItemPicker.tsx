"use client";

import { useMemo, useState } from "react";
import { cleanItemName, itemKey, suggestItems } from "@/lib/itemKey";

export type PickerItem = {
  id: string;
  name: string;
  default_unit?: string | null;
  aliases?: string[] | null;
};

export type PickChoice = { ingredientId: string } | { newName: string };

// Choose the master catalog item a piece of wording refers to: suggested
// matches, a search over the whole catalog, or a new item (name pre-cleaned
// from the wording, editable).
export default function ItemPicker({
  text,
  catalog,
  onPick,
  busy = false,
  currentId,
}: {
  text: string;
  catalog: PickerItem[];
  onPick: (choice: PickChoice) => void;
  busy?: boolean;
  currentId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState(() => cleanItemName(text));

  const suggestions = useMemo(
    () => suggestItems(text, catalog, 4).filter((s) => s.id !== currentId),
    [text, catalog, currentId],
  );
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return catalog
      .filter(
        (c) =>
          c.id !== currentId &&
          (c.name.toLowerCase().includes(q) ||
            (c.aliases ?? []).some((a) => a.toLowerCase().includes(q))),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [query, catalog, currentId]);

  const newKey = itemKey(newName);
  const clash = newKey ? catalog.find((c) => itemKey(c.name) === newKey) : undefined;

  const chip =
    "rounded-full border px-3 py-1.5 text-sm disabled:opacity-50 sm:py-1";

  return (
    <div className="flex flex-col gap-2">
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs uppercase tracking-wide text-slate-400">
            Suggested
          </span>
          {suggestions.map((s) => (
            <button
              key={s.id}
              type="button"
              disabled={busy}
              onClick={() => onPick({ ingredientId: s.id })}
              className={`${chip} border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search the catalog…"
        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
      />
      {results.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {results.map((r) => (
            <button
              key={r.id}
              type="button"
              disabled={busy}
              onClick={() => onPick({ ingredientId: r.id })}
              className={`${chip} border-slate-300 bg-white text-slate-700 hover:bg-slate-50`}
            >
              {r.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          aria-label="New item name"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          disabled={busy || !newKey}
          onClick={() =>
            clash
              ? onPick({ ingredientId: clash.id })
              : onPick({ newName: newName.trim() })
          }
          className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          {clash ? `Use “${clash.name}”` : "New item"}
        </button>
      </div>
    </div>
  );
}
