"use client";

import {
  isPinnedCategory,
  sortCategoryNames,
  type CategoryInfo,
} from "@/lib/recipeCategories";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useItemThumbs } from "@/lib/useItemThumbs";
import { useHere } from "@/lib/useHere";
import { catalogItemHref } from "@/lib/catalogLink";
import NoteForm from "@/components/NoteForm";
import SimpleMarkdown from "@/components/SimpleMarkdown";

// One part of the meal: a recipe, an Item Catalog item, or a markdown note.
export type MealPartRow = {
  id: string;
  kind: "recipe" | "item" | "note";
  refId: string; // recipe or catalog item id; "" for a note
  label: string;
  note?: string;
};
type CatalogOption = { id: string; name: string; image_path: string | null };
type RecipeOption = {
  id: string;
  title: string;
  categories: string[]; // empty means uncategorized
  ingredients: string; // lowercased, space-joined ingredient names for search
};

export default function MealEditor({
  mealId,
  initialName,
  initialRecipes,
  allRecipes,
  categoryList,
  catalog,
}: {
  mealId: string;
  initialName: string;
  initialRecipes: MealPartRow[];
  allRecipes: RecipeOption[];
  categoryList: CategoryInfo[];
  catalog: CatalogOption[];
}) {
  const supabase = createClient();
  const router = useRouter();
  const here = useHere();
  const [name, setName] = useState(initialName);
  const [rows, setRows] = useState<MealPartRow[]>(initialRecipes);
  const [query, setQuery] = useState("");
  const [itemQuery, setItemQuery] = useState("");
  const [writing, setWriting] = useState(false);
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const [error, setError] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRecipes) for (const c of r.categories) set.add(c);
    return sortCategoryNames(set, categoryList);
  }, [allRecipes, categoryList]);

  const available = useMemo(() => {
    const used = new Set(
      rows.filter((r) => r.kind === "recipe").map((r) => r.refId),
    );
    const q = query.trim().toLowerCase();
    return allRecipes.filter((r) => {
      if (used.has(r.id)) return false;
      if (category && !r.categories.includes(category)) return false;
      if (!q) return true;
      return r.title.toLowerCase().includes(q) || r.ingredients.includes(q);
    });
  }, [rows, allRecipes, query, category]);

  // Photos for the catalog items in this meal.
  const photoPath = useMemo(
    () => new Map(catalog.map((c) => [c.id, c.image_path])),
    [catalog],
  );
  const thumbs = useItemThumbs(
    rows.filter((r) => r.kind === "item").map((r) => photoPath.get(r.refId)),
  );

  const allUsed =
    rows.filter((r) => r.kind === "recipe").length >= allRecipes.length;

  // The catalog is long, so matches only show once something is typed.
  const itemMatches = useMemo(() => {
    const q = itemQuery.trim().toLowerCase();
    if (!q) return [];
    return catalog
      .filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const as = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bs = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return as - bs || a.name.localeCompare(b.name);
      })
      .slice(0, 8);
  }, [itemQuery, catalog]);

  // Append one part; exactly one of the three columns is set.
  async function addPart(part: {
    recipe_id?: string;
    ingredient_id?: string;
    note?: string;
  }) {
    setError(null);
    const sort_order = rows.length;
    const { data, error } = await supabase
      .from("meal_recipes")
      .insert({
        meal_id: mealId,
        recipe_id: part.recipe_id ?? null,
        ingredient_id: part.ingredient_id ?? null,
        note: part.note ?? null,
        sort_order,
      })
      .select("id")
      .single();
    if (error) {
      setError(error.message);
      return null;
    }
    return data!.id as string;
  }

  async function saveName() {
    const trimmed = name.trim();
    if (!trimmed) return;
    const { error } = await supabase
      .from("meals")
      .update({ name: trimmed })
      .eq("id", mealId);
    if (error) setError(error.message);
  }

  async function addRecipe(recipeId: string) {
    const recipe = allRecipes.find((r) => r.id === recipeId);
    if (!recipe) return;
    const id = await addPart({ recipe_id: recipeId });
    if (!id) return;
    setRows((r) => [
      ...r,
      { id, kind: "recipe", refId: recipeId, label: recipe.title },
    ]);
  }

  async function addItem(item: CatalogOption) {
    const id = await addPart({ ingredient_id: item.id });
    if (!id) return;
    setRows((r) => [...r, { id, kind: "item", refId: item.id, label: item.name }]);
    setItemQuery("");
  }

  async function addNote(text: string): Promise<boolean> {
    const id = await addPart({ note: text });
    if (!id) return false;
    setRows((r) => [...r, { id, kind: "note", refId: "", label: "", note: text }]);
    setWriting(false);
    return true;
  }

  async function saveNote(rowId: string, text: string): Promise<boolean> {
    setError(null);
    const { error } = await supabase
      .from("meal_recipes")
      .update({ note: text })
      .eq("id", rowId);
    if (error) {
      setError(error.message);
      return false;
    }
    setRows((r) => r.map((x) => (x.id === rowId ? { ...x, note: text } : x)));
    setEditingNote(null);
    return true;
  }

  async function removePart(rowId: string) {
    const { error } = await supabase
      .from("meal_recipes")
      .delete()
      .eq("id", rowId);
    if (error) return setError(error.message);
    setRows((r) => r.filter((x) => x.id !== rowId));
  }

  // Swap with the neighbour and renumber the whole meal, so older meals whose
  // rows all share sort_order 0 end up in a stable order too.
  async function move(rowId: string, dir: -1 | 1) {
    const idx = rows.findIndex((r) => r.id === rowId);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[idx], next[j]] = [next[j], next[idx]];
    setRows(next);
    const results = await Promise.all(
      next.map((r, i) =>
        supabase.from("meal_recipes").update({ sort_order: i }).eq("id", r.id),
      ),
    );
    const failed = results.find((res) => res.error);
    if (failed?.error) setError(failed.error.message);
  }

  async function deleteMeal() {
    if (!confirm(`Delete the meal "${name}"? This can't be undone.`)) return;
    const { error } = await supabase.from("meals").delete().eq("id", mealId);
    if (error) return setError(error.message);
    router.push("/family/meals");
  }

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-600">Meal name</span>
        <div className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2"
          />
          <button
            onClick={saveName}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Save
          </button>
        </div>
      </label>

      <section>
        <h2 className="mb-2 font-semibold">In this meal</h2>
        {rows.length === 0 ? (
          <p className="mb-3 text-sm text-slate-500">
            Nothing yet. Add recipes, items from the catalog, or notes below.
          </p>
        ) : (
          <ul className="mb-3 flex flex-col gap-2">
            {rows.map((row, i) =>
              row.kind === "note" && editingNote === row.id ? (
                <li
                  key={row.id}
                  className="rounded-lg border border-amber-200 bg-amber-50/50 p-2"
                >
                  <NoteForm
                    initial={row.note ?? ""}
                    onSave={(text) => saveNote(row.id, text)}
                    onCancel={() => setEditingNote(null)}
                  />
                </li>
              ) : (
                <li
                  key={row.id}
                  className={`flex gap-2 rounded-lg border px-4 py-3 ${
                    row.kind === "note"
                      ? "items-start border-amber-200 bg-amber-50"
                      : "items-center border-slate-200 bg-white"
                  }`}
                >
                  {row.kind === "recipe" && <span>📖</span>}
                  {row.kind === "item" && thumbs[photoPath.get(row.refId) ?? ""] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumbs[photoPath.get(row.refId) ?? ""]}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded object-cover"
                    />
                  )}
                  {row.kind === "note" ? (
                    <button
                      type="button"
                      onClick={() => setEditingNote(row.id)}
                      className="min-w-0 flex-1 text-left text-sm"
                      aria-label="Edit note"
                    >
                      <SimpleMarkdown text={row.note ?? ""} />
                    </button>
                  ) : (
                    <Link
                      href={
                        row.kind === "recipe"
                          ? `/recipes/${row.refId}`
                          : catalogItemHref(row.refId, here)
                      }
                      className="min-w-0 flex-1 truncate hover:underline"
                    >
                      {row.label}
                    </Link>
                  )}
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => move(row.id, -1)}
                      disabled={i === 0}
                      className="px-1 text-slate-400 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      ↑
                    </button>
                    <button
                      onClick={() => move(row.id, 1)}
                      disabled={i === rows.length - 1}
                      className="px-1 text-slate-400 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      ↓
                    </button>
                    <button
                      onClick={() => removePart(row.id)}
                      className="pl-1 text-sm text-slate-400 hover:text-red-600"
                    >
                      Remove
                    </button>
                  </span>
                </li>
              ),
            )}
          </ul>
        )}

        <h3 className="mb-2 mt-4 text-sm font-semibold text-slate-600">
          Add a recipe
        </h3>
        {allRecipes.length === 0 ? (
          <p className="text-sm text-slate-400">
            Create recipes first, then add them here.
          </p>
        ) : allUsed ? (
          <p className="text-sm text-slate-400">
            All recipes are already in this meal.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search recipes or ingredients…"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm sm:w-48"
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {isPinnedCategory(c, categoryList) ? `📌 ${c}` : c}
                  </option>
                ))}
              </select>
            </div>

            {available.length === 0 ? (
              <p className="text-sm text-slate-400">
                No recipes match your filters.
              </p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-1 overflow-auto rounded-lg border border-slate-200 p-1">
                {available.map((r) => (
                  <li key={r.id}>
                    <button
                      onClick={() => addRecipe(r.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-emerald-50"
                    >
                      <span className="truncate">{r.title}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {r.categories.length > 0 && (
                          <span className="hidden text-xs text-slate-400 sm:inline">
                            {r.categories.join(", ")}
                          </span>
                        )}
                        <span className="font-medium text-emerald-700">
                          + Add
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-600">
          Add from the Item Catalog
        </h3>
        {catalog.length === 0 ? (
          <p className="text-sm text-slate-400">The Item Catalog is empty.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <input
              value={itemQuery}
              onChange={(e) => setItemQuery(e.target.value)}
              placeholder="Search items (e.g. tortilla chips)…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            {itemQuery.trim() &&
              (itemMatches.length === 0 ? (
                <p className="text-sm text-slate-400">No items match.</p>
              ) : (
                <ul className="flex flex-col gap-1 rounded-lg border border-slate-200 p-1">
                  {itemMatches.map((c) => (
                    <li key={c.id}>
                      <button
                        onClick={() => addItem(c)}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-emerald-50"
                      >
                        <span className="truncate">{c.name}</span>
                        <span className="shrink-0 font-medium text-emerald-700">
                          + Add
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ))}
          </div>
        )}

        <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-600">
          Add a note
        </h3>
        {writing ? (
          <NoteForm
            saveLabel="Add note"
            onSave={addNote}
            onCancel={() => setWriting(false)}
          />
        ) : (
          <button
            onClick={() => setWriting(true)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
          >
            + Note
          </button>
        )}
      </section>

      <div className="border-t border-slate-200 pt-4">
        <button
          onClick={deleteMeal}
          className="text-sm font-medium text-red-600 hover:text-red-700"
        >
          Delete meal
        </button>
      </div>
    </div>
  );
}
