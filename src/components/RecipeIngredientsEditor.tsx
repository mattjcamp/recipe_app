"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { findItem } from "@/lib/itemKey";
import { ensureIngredient } from "@/app/(app)/family/catalog/linkActions";
import ItemPicker, { type PickChoice, type PickerItem } from "./ItemPicker";

export type RecipeIngredientRow = {
  id?: string | null; // persisted recipe_ingredients.id (null for unsaved rows)
  ingredient_id: string | null;
  name: string;
  quantity: string;
  unit: string;
  note?: string; // carried through so a bulk save doesn't wipe per-item notes
  is_heading?: boolean;
  made_here?: boolean; // made in an earlier step of this recipe (e.g. levain)
};

type CatalogItem = PickerItem;

// Markdown editing rebuilds every row from text; keep each row's catalog link
// when its wording is unchanged so manual links aren't lost.
function carryLinks(
  next: RecipeIngredientRow[],
  prev: RecipeIngredientRow[],
): RecipeIngredientRow[] {
  const byName = new Map<string, RecipeIngredientRow>();
  for (const r of prev) {
    if (!r.is_heading && (r.ingredient_id || r.made_here))
      byName.set(r.name.trim().toLowerCase(), r);
  }
  return next.map((r) => {
    if (r.is_heading) return r;
    const old = byName.get(r.name.trim().toLowerCase());
    return old
      ? { ...r, ingredient_id: old.ingredient_id, made_here: old.made_here, id: r.id ?? old.id }
      : r;
  });
}

// One ingredient per line. Headings start with "#". Ingredients read
// "name, quantity unit (note)" — matching how they show on the recipe.
function rowsToMarkdown(rows: RecipeIngredientRow[]): string {
  return rows
    .map((r) => {
      if (r.is_heading) return `# ${r.name}`.trimEnd();
      const measure = [r.quantity, r.unit]
        .map((s) => (s || "").trim())
        .filter(Boolean)
        .join(" ");
      let line = `- ${r.name}`.trimEnd();
      if (measure) line += `, ${measure}`;
      if (r.note && r.note.trim()) line += ` (${r.note.trim()})`;
      return line;
    })
    .join("\n");
}

function markdownToRows(text: string): RecipeIngredientRow[] {
  const out: RecipeIngredientRow[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith("#")) {
      out.push({
        id: null,
        ingredient_id: null,
        name: line.replace(/^#+\s*/, "").trim(),
        quantity: "",
        unit: "",
        is_heading: true,
      });
      continue;
    }

    let body = line.replace(/^[-*]\s+/, "").trim();

    // Trailing "(note)".
    let note = "";
    const noteMatch = body.match(/\(([^)]*)\)\s*$/);
    if (noteMatch) {
      note = noteMatch[1].trim();
      body = body.slice(0, noteMatch.index).trim();
    }

    // Split "name, measure" on the last comma; parse a leading quantity.
    let name = body;
    let quantity = "";
    let unit = "";
    const ci = body.lastIndexOf(",");
    if (ci !== -1) {
      name = body.slice(0, ci).trim();
      const measure = body.slice(ci + 1).trim();
      const qm = measure.match(
        /^(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.?\d+)(?:\s+(.*))?$/,
      );
      if (qm) {
        quantity = qm[1].trim();
        unit = (qm[2] || "").trim();
      } else {
        unit = measure;
      }
    }

    if (!name && !note) continue;
    out.push({
      id: null,
      ingredient_id: null,
      name,
      quantity,
      unit,
      note: note || undefined,
    });
  }
  return out;
}

// Structured recipe-ingredient editor: add from the shared catalog (or free
// text), each with a recipe-specific quantity + unit. Serializes to a hidden
// `ingredients_json` field so the recipe server action can persist the rows.
export default function RecipeIngredientsEditor({
  initial,
  catalog: initialCatalog,
  recipeId,
}: {
  initial: RecipeIngredientRow[];
  catalog: CatalogItem[];
  recipeId?: string;
}) {
  const [rows, setRows] = useState<RecipeIngredientRow[]>(initial);
  const [catalog, setCatalog] = useState<CatalogItem[]>(initialCatalog);
  const [linking, setLinking] = useState<number | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const byId = useMemo(() => new Map(catalog.map((c) => [c.id, c])), [catalog]);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"list" | "markdown">("list");
  const [md, setMd] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    return catalog
      .filter(
        (c) => c.name.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [text, catalog]);

  function addRow(name: string, ingredientId: string | null, unit: string) {
    const t = name.trim();
    if (!t) return;
    setRows((r) => [
      ...r,
      { ingredient_id: ingredientId, name: t, quantity: "", unit: unit || "" },
    ]);
    setText("");
    setOpen(false);
    inputRef.current?.focus();
  }
  function update(i: number, patch: Partial<RecipeIngredientRow>) {
    setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  }
  function remove(i: number) {
    setRows((r) => r.filter((_, idx) => idx !== i));
    setLinking(null);
  }

  async function pickLink(i: number, choice: PickChoice) {
    setLinkError(null);
    if ("ingredientId" in choice) {
      update(i, { ingredient_id: choice.ingredientId });
      setLinking(null);
      return;
    }
    setLinkBusy(true);
    const res = await ensureIngredient(choice.newName);
    setLinkBusy(false);
    if (!res.ok) {
      setLinkError(res.message);
      return;
    }
    setCatalog((c) => (c.some((x) => x.id === res.item.id) ? c : [...c, res.item]));
    update(i, { ingredient_id: res.item.id });
    setLinking(null);
  }

  // The catalog item a row points at: its explicit link, or the item its
  // wording will auto-link to when saved.
  function linkFor(row: RecipeIngredientRow) {
    if (row.ingredient_id) return byId.get(row.ingredient_id) ?? null;
    return findItem(row.name, catalog) ?? null;
  }
  const unlinkedCount = rows.filter(
    (r) => !r.is_heading && !r.made_here && r.name.trim() && !linkFor(r),
  ).length;
  function addHeading() {
    setRows((r) => [...r, { ingredient_id: null, name: "", quantity: "", unit: "", is_heading: true }]);
  }
  function move(i: number, dir: -1 | 1) {
    setRows((r) => {
      const j = i + dir;
      if (j < 0 || j >= r.length) return r;
      const copy = [...r];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });
  }

  function enterMarkdown() {
    setMd(rowsToMarkdown(rows));
    setOpen(false);
    setLinking(null);
    setMode("markdown");
  }
  function exitMarkdown() {
    setRows((prev) => carryLinks(markdownToRows(md), prev));
    setMode("list");
  }
  function onMarkdownChange(value: string) {
    // Keep rows in sync as the user types so the hidden field stays current.
    setMd(value);
    setRows((prev) => carryLinks(markdownToRows(value), prev));
  }

  return (
    <div>
      <input type="hidden" name="ingredients_json" value={JSON.stringify(rows)} />
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-600">Ingredients</span>
        <button
          type="button"
          onClick={mode === "list" ? enterMarkdown : exitMarkdown}
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {mode === "list" ? "Edit as markdown" : "Done editing markdown"}
        </button>
      </div>

      {mode === "markdown" ? (
        <div className="mt-2">
          <p className="mb-1 text-xs text-slate-400">
            One ingredient per line as{" "}
            <code>name, quantity unit (note)</code>. Start a line with{" "}
            <code>#</code> for a heading.
          </p>
          <textarea
            value={md}
            onChange={(e) => onMarkdownChange(e.target.value)}
            rows={Math.max(6, md.split("\n").length + 1)}
            placeholder={
              "# For the sauce\n- Tomato paste, 2 tbsp\n- Garlic, 2 cloves (minced)"
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
          />
        </div>
      ) : (
        <>
      <div className="relative mb-2 mt-1">
        <input
          ref={inputRef}
          value={text}
          autoComplete="off"
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addRow(text, null, "");
            }
          }}
          placeholder="Add ingredient — type or pick from catalog"
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
        />
        {open && matches.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow">
            {matches.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addRow(m.name, m.id, "")}
                  className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                >
                  <span>{m.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((row, i) => {
            const link = row.is_heading || row.made_here ? null : linkFor(row);
            return (
            <li
              key={i}
              className={`rounded-lg border px-2 py-2 ${
                row.is_heading
                  ? "border-slate-200 bg-slate-100"
                  : link || row.made_here || !row.name.trim()
                    ? "border-slate-200 bg-white"
                    : "border-amber-300 bg-white"
              }`}
            >
             <div className="flex items-center gap-2">
              {row.is_heading ? (
                <input
                  value={row.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                  placeholder="Heading (e.g. For the sauce)"
                  className="flex-1 rounded border border-slate-300 px-2 py-1 text-sm font-semibold uppercase tracking-wide"
                />
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-sm">
                    {link ? (
                      <Link
                        href={`/family/catalog/${link.id}`}
                        className="flex items-center gap-1.5 hover:text-emerald-700"
                      >
                        <span className="truncate">{link.name}</span>
                        <span className="text-slate-300">›</span>
                      </Link>
                    ) : (
                      <span className="block truncate">{row.name}</span>
                    )}
                    {row.made_here && (
                      <span className="block text-xs text-slate-400">
                        made in this recipe
                      </span>
                    )}
                    {!link && !row.made_here && (
                      <button
                        type="button"
                        onClick={() => setLinking(linking === i ? null : i)}
                        className="block max-w-full truncate text-left text-xs font-medium text-amber-600 hover:underline"
                        title="Link to a catalog item"
                      >
                        ⚠ Not in catalog — link
                      </button>
                    )}
                  </span>
                  <input
                    value={row.quantity}
                    onChange={(e) => update(i, { quantity: e.target.value })}
                    placeholder="Qty"
                    className="w-14 rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                  <input
                    value={row.unit}
                    onChange={(e) => update(i, { unit: e.target.value })}
                    placeholder="unit"
                    className="w-16 rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                  {recipeId && row.id && (
                    <Link
                      href={`/recipes/${recipeId}/ingredients/${row.id}`}
                      className="px-1 text-sm font-medium text-emerald-700 hover:underline"
                      title="Edit on its own screen"
                    >
                      Edit
                    </Link>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                className="px-1 text-slate-400 disabled:opacity-30"
                aria-label="Move up"
              >
                ↑
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === rows.length - 1}
                className="px-1 text-slate-400 disabled:opacity-30"
                aria-label="Move down"
              >
                ↓
              </button>
              <button
                type="button"
                onClick={() => remove(i)}
                className="px-1 text-slate-400 hover:text-red-600"
                aria-label="Remove"
              >
                ✕
              </button>
             </div>
              {linking === i && !row.is_heading && !link && (
                <div className="mt-2 border-t border-slate-100 pt-2">
                  {linkError && (
                    <p className="mb-2 text-xs text-red-600">{linkError}</p>
                  )}
                  <ItemPicker
                    text={row.name}
                    catalog={catalog}
                    busy={linkBusy}
                    onPick={(c) => pickLink(i, c)}
                  />
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}
      {unlinkedCount > 0 && (
        <p className="mt-2 text-xs text-amber-700">
          ⚠ {unlinkedCount} ingredient{unlinkedCount === 1 ? " isn't" : "s aren't"} in
          the catalog yet. Tap “link” to match {unlinkedCount === 1 ? "it" : "each"} to
          an item, or save and link later.
        </p>
      )}

      <button
        type="button"
        onClick={addHeading}
        className="mt-2 text-sm font-medium text-emerald-700 hover:underline"
      >
        + Add heading
      </button>
        </>
      )}
    </div>
  );
}
