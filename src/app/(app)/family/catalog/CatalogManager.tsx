"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Ingredient, Location } from "@/lib/database.types";
import { findItem, itemKey } from "@/lib/itemKey";
import { useItemThumbs } from "@/lib/useItemThumbs";

function aisleSortKey(loc: Location | null): number {
  if (!loc) return Number.POSITIVE_INFINITY;
  const n = parseInt(loc.aisle_num ?? "", 10);
  return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n;
}

export default function CatalogManager({
  initial,
  familyId,
  locations = {},
}: {
  initial: Ingredient[];
  familyId: string;
  locations?: Record<string, Location>;
}) {
  const supabase = createClient();
  const [items, setItems] = useState<Ingredient[]>(initial);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);

  // quick-add field (name only; full detail is on the item screen)
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter(
          (i) =>
            i.name.toLowerCase().includes(q) ||
            (i.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
        )
      : items;
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [items, query]);

  // Photo thumbnails, signed in one batch and cached for offline like the
  // grocery list's.
  const thumbs = useItemThumbs(items.map((i) => i.image_path));

  // Grouped by location (aisle), walked in aisle-number order, like the
  // grocery list and pantry.
  const groups = useMemo(() => {
    const byKey = new Map<string, { loc: Location | null; items: Ingredient[] }>();
    for (const i of filtered) {
      const loc = i.location_id ? locations[i.location_id] ?? null : null;
      const key = loc ? loc.id : "__none__";
      if (!byKey.has(key)) byKey.set(key, { loc, items: [] });
      byKey.get(key)!.items.push(i);
    }
    return [...byKey.values()].sort((a, b) => {
      const ak = aisleSortKey(a.loc);
      const bk = aisleSortKey(b.loc);
      if (ak !== bk) return ak - bk;
      return (a.loc?.aisle ?? "").localeCompare(b.loc?.aisle ?? "");
    });
  }, [filtered, locations]);
  const showHeadings = groups.some((g) => g.loc);

  function row(i: Ingredient) {
    return (
      <li key={i.id}>
        <Link
          href={`/family/catalog/${i.id}`}
          className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 hover:border-emerald-300"
        >
          {i.image_path && thumbs[i.image_path] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbs[i.image_path]}
              alt=""
              loading="lazy"
              className="h-11 w-11 shrink-0 rounded-md object-cover"
            />
          ) : (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-slate-100 text-lg opacity-70">
              {i.recipe_id ? "📖" : "🛒"}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{i.name}</span>
            {query.trim() &&
              !i.name.toLowerCase().includes(query.trim().toLowerCase()) && (
                <span className="block truncate text-xs text-slate-400">
                  merged in:{" "}
                  {(i.aliases ?? []).find((a) =>
                    a.toLowerCase().includes(query.trim().toLowerCase()),
                  )}
                </span>
              )}
            {i.notes && (
              <span className="block truncate text-sm text-slate-500">
                {i.notes}
              </span>
            )}
          </span>
          <span className="text-slate-300">›</span>
        </Link>
      </li>
    );
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const dupe = findItem(trimmed, items);
    if (dupe) {
      setError(
        itemKey(dupe.name) === itemKey(trimmed)
          ? `"${trimmed}" is already in the catalog as "${dupe.name}".`
          : `"${trimmed}" was merged into "${dupe.name}". To make it its own item again, remove it under "Merged in" on "${dupe.name}".`,
      );
      return;
    }
    setAdding(true);
    setError(null);
    const { data, error } = await supabase
      .from("ingredients")
      .insert({ name: trimmed, family_id: familyId })
      .select("*")
      .single();
    setAdding(false);
    if (error) {
      setError(
        error.code === "23505"
          ? `"${trimmed}" is already in the catalog.`
          : error.message,
      );
      return;
    }
    setItems((c) => [...c, data as Ingredient]);
    setName("");
  }

  return (
    <div>
      <form onSubmit={addItem} className="mb-4 flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Add item (e.g. Eggs)"
          className="flex-1 rounded-lg border border-slate-300 px-3 py-2"
        />
        <button
          disabled={adding}
          className="rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-700"
        >
          {adding ? "…" : "Add"}
        </button>
      </form>

      {error && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search ${items.length} items…`}
        className="mb-3 w-full rounded-lg border border-slate-300 px-3 py-2"
      />

      {filtered.length === 0 && (
        <p className="text-sm text-slate-500">No matching items.</p>
      )}
      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <section key={g.loc?.id ?? "__none__"}>
            {showHeadings && (
              <h2 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {g.loc ? g.loc.aisle || "Aisle" : "No aisle"}
              </h2>
            )}
            <ul className="flex flex-col gap-1">{g.items.map(row)}</ul>
          </section>
        ))}
      </div>
    </div>
  );
}
