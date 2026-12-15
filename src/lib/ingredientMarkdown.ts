import { cleanItemName, findItem, itemKey, type CatalogLike } from "./itemKey";
import type { RecipeIngredientRow } from "@/components/RecipeIngredientsEditor";

// Markdown view of a recipe's ingredient list, and the catalog links that go
// with it.
//
// One ingredient per line. Headings start with "#". Ingredients read
// "name, quantity unit (note)" — matching how they show on the recipe.

// Linked rows are written with their Item Catalog name, the same name the
// list view and the recipe show, rather than the wording they were saved with.
export function rowsToMarkdown(
  rows: RecipeIngredientRow[],
  catalog: CatalogLike[] = [],
): string {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  return rows
    .map((r) => {
      if (r.is_heading) return `# ${r.name}`.trimEnd();
      const name =
        (!r.made_here && r.ingredient_id && byId.get(r.ingredient_id)?.name) || r.name;
      const measure = [r.quantity, r.unit]
        .map((s) => (s || "").trim())
        .filter(Boolean)
        .join(" ");
      let line = `- ${name}`.trimEnd();
      if (measure) line += `, ${measure}`;
      if (r.note && r.note.trim()) line += ` (${r.note.trim()})`;
      return line;
    })
    .join("\n");
}

export function markdownToRows(text: string): RecipeIngredientRow[] {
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

// The catalog item a markdown line names: same matching rule as the database
// (case, punctuation and simple plurals ignored), then the same wording with
// amounts, units and asides stripped ("2 large eggs" → "Eggs").
export function resolveCatalogItem<T extends CatalogLike>(
  name: string,
  catalog: T[],
): T | undefined {
  const direct = findItem(name, catalog);
  if (direct) return direct;
  const cleaned = cleanItemName(name);
  return cleaned && cleaned !== name ? findItem(cleaned, catalog) : undefined;
}

// Markdown editing rebuilds every row from text. Give each row the catalog
// link the list control would have given it:
//   1. a line that still names a row from before keeps that row's link (and
//      its saved wording and id), so manual links and "made in this recipe"
//      marks survive — whether the line shows the saved wording or the
//      catalog name;
//   2. any other line is linked to the catalog item its name matches.
// Lines that match nothing stay unlinked and show "Not in catalog" as before.
export function linkMarkdownRows(
  next: RecipeIngredientRow[],
  prev: RecipeIngredientRow[],
  catalog: CatalogLike[],
): RecipeIngredientRow[] {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  // Key → earlier row, by the name its line is written with: the catalog name
  // for a linked row, its own wording otherwise (a "made in this recipe" line,
  // or a link to an item missing from the catalog list). viaCatalog marks the
  // former, whose saved wording differs from what the line shows.
  const byKey = new Map<string, { row: RecipeIngredientRow; viaCatalog: boolean }>();
  for (const r of prev) {
    if (r.is_heading || !(r.ingredient_id || r.made_here)) continue;
    const item = !r.made_here && r.ingredient_id ? byId.get(r.ingredient_id) : undefined;
    const k = itemKey(item ? item.name : r.name);
    if (k && !byKey.has(k)) byKey.set(k, { row: r, viaCatalog: !!item });
  }
  const used = new Set<RecipeIngredientRow>();
  return next.map((r) => {
    if (r.is_heading) return r;
    const k = itemKey(r.name);
    const hit = k ? byKey.get(k) : undefined;
    if (hit && !used.has(hit.row)) {
      const old = hit.row;
      used.add(old);
      return {
        ...r,
        // A line showing the catalog name keeps the wording it was saved with.
        name: hit.viaCatalog ? old.name : r.name,
        ingredient_id: old.ingredient_id,
        made_here: old.made_here,
        id: r.id ?? old.id,
      };
    }
    const item = resolveCatalogItem(r.name, catalog);
    return item ? { ...r, ingredient_id: item.id } : r;
  });
}
