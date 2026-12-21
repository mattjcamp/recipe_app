"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useOnline } from "@/lib/useOnline";
import { useItemThumbs } from "@/lib/useItemThumbs";
import { useHere } from "@/lib/useHere";
import { catalogItemHref } from "@/lib/catalogLink";
import { withDeadline } from "@/lib/offline/deadline";
import { trackSync } from "@/lib/offline/activity";
import {
  getCachedPlanEntries,
  replacePlanEntries,
  type CachedPlanEntry,
  type PlanEntryKind,
} from "@/lib/offline/plan";
import NoteForm from "@/components/NoteForm";
import {
  isPinnedCategory,
  sortCategoryNames,
  type CategoryInfo,
} from "@/lib/recipeCategories";
import SimpleMarkdown from "@/components/SimpleMarkdown";

// The cached shape plus the display label, which is resolved from the meal,
// recipe and catalog lists the server rendered rather than stored.
type Entry = CachedPlanEntry & { label: string };
type Option = { id: string; name: string };
// One part of a saved meal: exactly one of recipe, catalog item or note.
export type MealPart = {
  meal_id: string;
  recipe_id: string | null;
  ingredient_id: string | null;
  note: string | null;
};
// What the day adder hands back.
type AddChoice =
  | { kind: "meal" | "recipe" | "item"; id: string }
  | { kind: "note"; text: string };

// The meal_plan_entries columns for one recipe / item / note.
function target(kind: PlanEntryKind, refId: string, note?: string | null) {
  return {
    meal_id: kind === "meal" ? refId : null,
    recipe_id: kind === "recipe" ? refId : null,
    ingredient_id: kind === "item" ? refId : null,
    note: kind === "note" ? (note ?? "") : null,
  };
}

function kindOf(e: {
  meal_id: string | null;
  recipe_id: string | null;
  ingredient_id?: string | null;
}): PlanEntryKind {
  if (e.meal_id) return "meal";
  if (e.recipe_id) return "recipe";
  if (e.ingredient_id) return "item";
  return "note";
}

// Catalog items and notes show no icon: an item shows its photo when it has
// one, otherwise just its name.
const ICON: Partial<Record<PlanEntryKind, string>> = {
  meal: "🍽️",
  recipe: "📖",
};
// `search` includes the title + ingredient names (lowercased) for filtering.
type RecipeOption = Option & { categories: string[]; search: string };

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

// Display order for the day cards: Saturday leads, then Sunday..Friday.
// Values are day_of_week indexes into DAYS, so stored data is untouched.
const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5];

export default function PlanWeek({
  familyId,
  meals,
  recipes,
  items,
  mealParts,
  recipeThumbs = {},
  categoryList = [],
}: {
  familyId: string;
  categoryList?: CategoryInfo[]; // for pinned-first category order
  meals: Option[];
  recipes: RecipeOption[];
  items: (Option & { image_path?: string | null })[]; // the Item Catalog
  mealParts: MealPart[]; // in sort order
  recipeThumbs?: Record<string, string>;
}) {
  const supabase = createClient();
  const online = useOnline();

  // Meals and their parts are stateful so a day saved as a new meal shows up
  // in the picker without a reload.
  const [mealOpts, setMealOpts] = useState<Option[]>(meals);
  const [mealPartRows, setMealPartRows] = useState(mealParts);

  // meal id -> its parts (adding a meal expands into these)
  const partsByMeal = useMemo(() => {
    const map = new Map<string, MealPart[]>();
    for (const mp of mealPartRows) {
      const arr = map.get(mp.meal_id) ?? [];
      arr.push(mp);
      map.set(mp.meal_id, arr);
    }
    return map;
  }, [mealPartRows]);

  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Guards the cache-mirroring effect below: until the first load has run,
  // `entries` is still the empty initial value and writing it through would
  // reconcile the cached plan away.
  const loaded = useRef(false);

  const labelFor = useCallback(
    (kind: PlanEntryKind, refId: string) =>
      kind === "note"
        ? ""
        : ((kind === "meal"
            ? mealOpts.find((m) => m.id === refId)?.name
            : kind === "item"
              ? items.find((i) => i.id === refId)?.name
              : recipes.find((r) => r.id === refId)?.name) ?? "(removed)"),
    [mealOpts, recipes, items],
  );

  // Cache first, then refresh. Reading the local copy before touching the
  // network is what makes the plan readable in a store: the request that
  // follows may take a while or never arrive, and by then the week is already
  // on screen.
  const load = useCallback(async () => {
    const withLabels = (rows: CachedPlanEntry[]): Entry[] =>
      rows.map((r) => ({ ...r, label: labelFor(r.kind, r.refId) }));

    const cached = await getCachedPlanEntries();
    if (cached.length) setEntries(withLabels(cached));
    // From here on `entries` reflects the real plan, so it's safe to mirror.
    loaded.current = true;

    if (typeof navigator !== "undefined" && !navigator.onLine) return;

    const { data, error } = await trackSync(() =>
      withDeadline((signal) =>
        supabase
          .from("meal_plan_entries")
          .select("*")
          .order("sort_order", { ascending: true })
          .abortSignal(signal),
      ),
    );
    if (error) {
      // A timeout on a weak signal isn't worth a red banner when the cached
      // week is already showing — only speak up if there's nothing to show.
      if (cached.length === 0) setError(error.message);
      return;
    }

    const rows: CachedPlanEntry[] = (data ?? []).map((e) => ({
      id: e.id,
      day_of_week: e.day_of_week,
      sort_order: e.sort_order,
      kind: kindOf(e),
      refId: (e.meal_id ?? e.recipe_id ?? e.ingredient_id ?? "") as string,
      note: e.note ?? null,
    }));
    await replacePlanEntries(rows);
    setEntries(withLabels(rows));
  }, [supabase, labelFor]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep the local copy in step with what's on screen, so edits made in this
  // session are still there next time the plan is opened without a connection.
  useEffect(() => {
    if (!loaded.current) return;
    void replacePlanEntries(
      entries.map(({ id, day_of_week, sort_order, kind, refId, note }) => ({
        id,
        day_of_week,
        sort_order,
        kind,
        refId,
        note,
      })),
    );
  }, [entries]);

  const dayEntries = (dow: number) =>
    entries
      .filter((e) => e.day_of_week === dow)
      .sort((a, b) => a.sort_order - b.sort_order);

  async function addEntry(dow: number, choice: AddChoice): Promise<boolean> {
    // Adding a meal expands into the recipes, items and notes that make it up.
    const parts: { kind: PlanEntryKind; refId: string; note: string | null }[] =
      choice.kind === "note"
        ? [{ kind: "note", refId: "", note: choice.text }]
        : choice.kind === "meal"
          ? (partsByMeal.get(choice.id) ?? []).map((p) => {
              const kind = kindOf({ ...p, meal_id: null });
              return {
                kind,
                refId: p.recipe_id ?? p.ingredient_id ?? "",
                note: p.note,
              };
            })
          : [{ kind: choice.kind, refId: choice.id, note: null }];
    if (parts.length === 0) return false;

    const base = dayEntries(dow).length;
    const rows = parts.map((p, i) => ({
      family_id: familyId,
      day_of_week: dow,
      ...target(p.kind, p.refId, p.note),
      sort_order: base + i,
    }));

    setError(null);
    const { data, error } = await supabase
      .from("meal_plan_entries")
      .insert(rows)
      .select("id, meal_id, recipe_id, ingredient_id, note, sort_order");
    if (error) {
      setError(error.message);
      return false;
    }

    const added: Entry[] = (data ?? []).map((d) => {
      const kind = kindOf(d);
      const refId = (d.recipe_id ?? d.ingredient_id ?? "") as string;
      return {
        id: d.id,
        day_of_week: dow,
        sort_order: d.sort_order,
        kind,
        refId,
        note: d.note ?? null,
        label: labelFor(kind, refId),
      };
    });
    setEntries((e) => [...e, ...added]);
    return true;
  }

  async function updateNote(id: string, text: string): Promise<boolean> {
    setError(null);
    const { error } = await supabase
      .from("meal_plan_entries")
      .update({ note: text })
      .eq("id", id);
    if (error) {
      setError(error.message);
      return false;
    }
    setEntries((es) => es.map((e) => (e.id === id ? { ...e, note: text } : e)));
    return true;
  }

  async function removeEntry(id: string) {
    const { error } = await supabase
      .from("meal_plan_entries")
      .delete()
      .eq("id", id);
    if (error) return setError(error.message);
    setEntries((e) => e.filter((x) => x.id !== id));
  }

  async function reorder(id: string, dir: -1 | 1) {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    const list = dayEntries(entry.day_of_week);
    const idx = list.findIndex((e) => e.id === id);
    const swapWith = list[idx + dir];
    if (!swapWith) return;
    const a = entry.sort_order;
    const b = swapWith.sort_order;
    setEntries((es) =>
      es.map((e) =>
        e.id === id
          ? { ...e, sort_order: b }
          : e.id === swapWith.id
            ? { ...e, sort_order: a }
            : e,
      ),
    );
    const r1 = await supabase
      .from("meal_plan_entries")
      .update({ sort_order: b })
      .eq("id", id);
    const r2 = await supabase
      .from("meal_plan_entries")
      .update({ sort_order: a })
      .eq("id", swapWith.id);
    if (r1.error || r2.error)
      setError(r1.error?.message ?? r2.error?.message ?? null);
  }

  // Snapshot a day's recipes, items and notes as a reusable named meal
  // (meals + meal_recipes).
  async function saveDayAsMeal(dow: number, name: string): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) return false;

    // In display order. A recipe appears once per meal (meal_recipes is
    // unique per recipe); legacy whole-meal entries aren't copied.
    const seenRecipes = new Set<string>();
    const parts = dayEntries(dow).filter((e) => {
      if (e.kind === "meal") return false;
      if (e.kind !== "recipe") return true;
      if (seenRecipes.has(e.refId)) return false;
      seenRecipes.add(e.refId);
      return true;
    });
    if (parts.length === 0) return false;

    setError(null);
    const { data: meal, error: mealErr } = await supabase
      .from("meals")
      .insert({ family_id: familyId, name: trimmed })
      .select("id, name")
      .single();
    if (mealErr || !meal) {
      setError(mealErr?.message ?? "Could not save meal.");
      return false;
    }

    const rows = parts.map((e, i) => {
      const { recipe_id, ingredient_id, note } = target(e.kind, e.refId, e.note);
      return {
        meal_id: meal.id as string,
        recipe_id,
        ingredient_id,
        note,
        sort_order: i,
      };
    });
    const { error: mrErr } = await supabase.from("meal_recipes").insert(rows);
    if (mrErr) {
      setError(mrErr.message);
      return false;
    }

    setMealOpts((m) =>
      [...m, { id: meal.id as string, name: meal.name as string }].sort(
        (a, b) => a.name.localeCompare(b.name),
      ),
    );
    setMealPartRows((r) => [
      ...r,
      ...rows.map(({ meal_id, recipe_id, ingredient_id, note }) => ({
        meal_id,
        recipe_id,
        ingredient_id,
        note,
      })),
    ]);
    return true;
  }

  // Notes can always be added, so the adder is always shown.
  // Photos of the catalog items on the plan (signed on the client, cached
  // for offline like the grocery list's thumbnails).
  const itemPhotoPath = useMemo(
    () => new Map(items.map((i) => [i.id, i.image_path ?? null])),
    [items],
  );
  const itemThumbs = useItemThumbs(
    entries.filter((e) => e.kind === "item").map((e) => itemPhotoPath.get(e.refId)),
  );

  const noOptions =
    mealOpts.length === 0 && recipes.length === 0 && items.length === 0;

  return (
    <div>
      {error && (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {noOptions && (
        <p className="mb-3 text-sm text-slate-400">
          Add recipes or catalog items first (the Recipes tab, or Family →
          Item Catalog). Notes can be added any time.
        </p>
      )}
      {!online && (
        <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Offline — this is your saved plan. Editing it needs a connection.
        </p>
      )}

      <div className="flex flex-col gap-3">
        {DAY_ORDER.map((dow) => {
          const name = DAYS[dow];
          const list = dayEntries(dow);
          return (
            <section
              key={dow}
              className="rounded-lg border border-slate-200 bg-white p-3"
            >
              <h2 className="mb-2 text-sm font-semibold">{name}</h2>

              {list.length > 0 && (
                <ul className="mb-2 flex flex-col gap-2">
                  {list.map((e, i) => (
                    <PlanRow
                      key={e.id}
                      entry={e}
                      thumb={
                        e.kind === "recipe"
                          ? recipeThumbs[e.refId]
                          : e.kind === "item"
                            ? itemThumbs[itemPhotoPath.get(e.refId) ?? ""]
                            : undefined
                      }
                      online={online}
                      first={i === 0}
                      last={i === list.length - 1}
                      onMove={(dir) => reorder(e.id, dir)}
                      onRemove={() => removeEntry(e.id)}
                      onSaveNote={(text) => updateNote(e.id, text)}
                    />
                  ))}
                </ul>
              )}

              {online && (
                <DayAdder
                  dayName={name}
                  meals={mealOpts}
                  recipes={recipes}
                  categoryList={categoryList}
                  items={items}
                  onAdd={(choice) => addEntry(dow, choice)}
                />
              )}

              {online && list.some((e) => e.kind !== "meal") && (
                <SaveDayAsMeal onSave={(n) => saveDayAsMeal(dow, n)} />
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// One entry on a day: a recipe, catalog item, note or legacy whole meal.
// Notes render their markdown and can be tapped to edit.
function PlanRow({
  entry: e,
  thumb,
  online,
  first,
  last,
  onMove,
  onRemove,
  onSaveNote,
}: {
  entry: Entry;
  thumb?: string;
  online: boolean;
  first: boolean;
  last: boolean;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onSaveNote: (text: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const here = useHere();

  if (editing) {
    return (
      <li className="rounded-lg border border-amber-200 bg-amber-50/50 p-2">
        <NoteForm
          initial={e.note ?? ""}
          onSave={async (text) => {
            const ok = await onSaveNote(text);
            if (ok) setEditing(false);
            return ok;
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  const href =
    e.kind === "meal"
      ? `/family/meals/${e.refId}`
      : e.kind === "recipe"
        ? `/recipes/${e.refId}`
        : e.kind === "item"
          ? catalogItemHref(e.refId, here)
          : null;

  return (
    <li
      className={`flex gap-2 rounded-lg border px-3 py-3 ${
        e.kind === "note"
          ? "items-start border-amber-200 bg-amber-50"
          : "items-center border-slate-200 bg-white"
      }`}
    >
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={thumb}
          alt=""
          className="h-10 w-10 shrink-0 rounded object-cover"
        />
      ) : ICON[e.kind] ? (
        <span className="text-lg">{ICON[e.kind]}</span>
      ) : null}
      {e.kind === "note" ? (
        online ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-w-0 flex-1 text-left text-sm"
            aria-label="Edit note"
          >
            <SimpleMarkdown text={e.note ?? ""} />
          </button>
        ) : (
          <div className="min-w-0 flex-1 text-sm">
            <SimpleMarkdown text={e.note ?? ""} />
          </div>
        )
      ) : (
        <Link
          href={href!}
          className="flex-1 truncate font-medium hover:underline"
        >
          {e.label}
        </Link>
      )}
      {online && (
        <span className="flex shrink-0 items-center">
          <button
            onClick={() => onMove(-1)}
            disabled={first}
            className="px-1 text-slate-400 disabled:opacity-30"
            aria-label="Move up"
          >
            ↑
          </button>
          <button
            onClick={() => onMove(1)}
            disabled={last}
            className="px-1 text-slate-400 disabled:opacity-30"
            aria-label="Move down"
          >
            ↓
          </button>
          <button
            onClick={onRemove}
            className="px-1 text-slate-400 hover:text-red-600"
            aria-label="Remove"
          >
            ✕
          </button>
        </span>
      )}
    </li>
  );
}

// Collapsed "save this day as a reusable meal" control: expands to a name
// input, calls onSave, and shows a brief confirmation.
function SaveDayAsMeal({
  onSave,
}: {
  onSave: (name: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const ok = await onSave(name);
    setBusy(false);
    if (ok) {
      setName("");
      setOpen(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    }
  }

  if (saved) {
    return (
      <p className="mt-2 text-sm text-emerald-700">
        Saved ✓ — find it under Family → Meals or in the picker above.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 text-sm text-slate-500 hover:text-emerald-700 hover:underline"
      >
        Save day as meal…
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="mt-2 flex gap-2">
      <input
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        placeholder="Meal name (e.g. Taco Night)"
        className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
      />
      <button
        disabled={busy || !name.trim()}
        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        {busy ? "…" : "Save"}
      </button>
      <button
        type="button"
        onClick={() => {
          setOpen(false);
          setName("");
        }}
        className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
      >
        Cancel
      </button>
    </form>
  );
}

// Per-day add control: a filter over meals, recipes and the Item Catalog,
// plus a button to write a markdown note.
function DayAdder({
  dayName,
  meals,
  recipes,
  categoryList,
  items,
  onAdd,
}: {
  dayName: string;
  meals: Option[];
  recipes: RecipeOption[];
  categoryList: CategoryInfo[];
  items: Option[];
  onAdd: (choice: AddChoice) => Promise<boolean>;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const ql = q.trim().toLowerCase();
  const mm = meals.filter((m) => m.name.toLowerCase().includes(ql));
  // Match recipe title OR any of its ingredient names.
  const rr = recipes.filter((r) => r.search.includes(ql));
  // The catalog is long, so items only show once something is typed.
  const ITEM_LIMIT = 8;
  const ii = ql
    ? items
        .filter((i) => i.name.toLowerCase().includes(ql))
        .sort((a, b) => {
          // Names starting with the query first ("egg" → Eggs before Nutmeg).
          const as = a.name.toLowerCase().startsWith(ql) ? 0 : 1;
          const bs = b.name.toLowerCase().startsWith(ql) ? 0 : 1;
          return as - bs || a.name.localeCompare(b.name);
        })
        .slice(0, ITEM_LIMIT)
    : [];

  // Group matching recipes by category: a recipe shows under each of its
  // categories, pinned categories first, Uncategorized last.
  const recipeGroups = new Map<string, RecipeOption[]>();
  for (const r of rr) {
    for (const key of r.categories.length ? r.categories : [""]) {
      if (!recipeGroups.has(key)) recipeGroups.set(key, []);
      recipeGroups.get(key)!.push(r);
    }
  }
  const recipeCats = [
    ...sortCategoryNames(
      [...recipeGroups.keys()].filter((k) => k !== ""),
      categoryList,
    ),
    ...(recipeGroups.has("") ? [""] : []),
  ];

  function pick(choice: AddChoice) {
    void onAdd(choice);
    setQ("");
    setOpen(false);
  }

  if (writing) {
    return (
      <NoteForm
        saveLabel="Add note"
        onSave={async (text) => {
          const ok = await onAdd({ kind: "note", text });
          if (ok) setWriting(false);
          return ok;
        }}
        onCancel={() => setWriting(false)}
      />
    );
  }

  const header =
    "px-3 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400";
  const option = "block w-full px-3 py-2 text-left text-sm hover:bg-slate-50";

  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <input
          value={q}
          autoComplete="off"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={`+ Add to ${dayName} — recipe or item…`}
          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
        />
        {open && (mm.length > 0 || rr.length > 0 || ii.length > 0) && (
          <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow">
            {mm.length > 0 && <li className={header}>Meals</li>}
            {mm.map((m) => (
              <li key={`m-${m.id}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick({ kind: "meal", id: m.id })}
                  className={option}
                >
                  🍽️ {m.name}
                </button>
              </li>
            ))}
            {ii.length > 0 && <li className={header}>Item Catalog</li>}
            {ii.map((i) => (
              <li key={`i-${i.id}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick({ kind: "item", id: i.id })}
                  className={option}
                >
                  {i.name}
                </button>
              </li>
            ))}
            {recipeCats.map((cat) => (
              <li key={`cat-${cat || "uncat"}`}>
                <p className={header}>
                  {cat && isPinnedCategory(cat, categoryList) ? "📌 " : ""}
                  {cat || "Uncategorized"}
                </p>
                <ul>
                  {recipeGroups.get(cat)!.map((r) => (
                    <li key={`r-${cat}-${r.id}`}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => pick({ kind: "recipe", id: r.id })}
                        className={option}
                      >
                        📖 {r.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button
        type="button"
        onClick={() => setWriting(true)}
        className="shrink-0 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
      >
        + Note
      </button>
    </div>
  );
}
