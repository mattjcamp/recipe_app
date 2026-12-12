import { splitMeasure } from "./measure";

// Matching recipe / pantry / list wording to master catalog items.
//
// `itemKey` MUST stay identical to public.item_key() in
// supabase/catalog_links.sql: the database auto-links rows by it, and the app
// uses it to predict what will link and to rank suggestions.

export function itemKey(text: string | null | undefined): string | null {
  if (text == null) return null;
  let k = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!k) return null;
  const m = k.match(/([a-z]+)$/);
  const w = m?.[1];
  if (w && w.length > 3) {
    if (/ies$/.test(w)) k = k.replace(/ies$/, "y");
    else if (/ie$/.test(w)) k = k.replace(/ie$/, "y");
    else if (/(oes|ches|shes|xes|sses)$/.test(w)) k = k.replace(/es$/, "");
    else if (/[^s]s$/.test(w)) k = k.replace(/s$/, "");
  }
  return k;
}

const UNITS = new Set(
  (
    "cup cups c tbsp tbs tablespoon tablespoons tsp teaspoon teaspoons oz ounce ounces " +
    "lb lbs pound pounds g gram grams kg ml l liter liters litre clove cloves can cans " +
    "package packages pkg pinch dash stick sticks slice slices large medium small whole " +
    "bunch head heads sprig sprigs jar bottle packet"
  ).split(" "),
);

// Strip quantities, units, "(170g)"-style asides and trailing prep notes so
// "(170g) Unsalted Butter, Melted And Slightly Cooled" reads "Unsalted Butter".
export function cleanItemName(text: string): string {
  const split = splitMeasure(text);
  let s = (split?.name ?? text).replace(/\([^)]*\)/g, " ");
  s = s.split(",")[0];
  s = s.replace(/^[\s\d/.½⅓⅔¼¾⅛-]+/, " ");
  const words = s.trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && UNITS.has(words[0].toLowerCase().replace(/\.$/, "")))
    words.shift();
  if (words[0]?.toLowerCase() === "of" && words.length > 1) words.shift();
  const out = words.join(" ").trim();
  return out
    ? out.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (r) => r.toLowerCase())
    : text.trim();
}

export type CatalogLike = { id: string; name: string; aliases?: string[] | null };

function tokens(s: string): string[] {
  return (itemKey(s) ?? "").split(" ").filter((t) => t.length > 1);
}

// Rank catalog items for a recipe wording. Exact key matches first, then items
// whose whole name appears in the wording (longest first, so "Unsalted Butter"
// beats "Butter"), then partial word overlap.
export function suggestItems<T extends CatalogLike>(
  text: string,
  catalog: T[],
  limit = 5,
): T[] {
  const cleaned = cleanItemName(text);
  const keys = [itemKey(text), itemKey(cleaned)].filter(Boolean) as string[];
  const hay = ` ${itemKey(text) ?? ""} `;
  const textTokens = new Set([...tokens(text), ...tokens(cleaned)]);

  const scored: { item: T; score: number }[] = [];
  for (const item of catalog) {
    const names = [item.name, ...(item.aliases ?? [])];
    let score = 0;
    for (const n of names) {
      const k = itemKey(n);
      if (!k) continue;
      if (keys.includes(k)) score = Math.max(score, 1000);
      else if (hay.includes(` ${k} `)) score = Math.max(score, 500 + k.length);
      else {
        const nt = tokens(n);
        const hits = nt.filter((t) => textTokens.has(t)).length;
        if (hits) score = Math.max(score, (100 * hits) / nt.length + hits);
      }
    }
    if (score > 0) scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((s) => s.item);
}

// The catalog item a wording will auto-link to (same rule as the database).
export function findItem<T extends CatalogLike>(
  text: string,
  catalog: T[],
): T | undefined {
  const k = itemKey(text);
  if (!k) return undefined;
  return (
    catalog.find((c) => itemKey(c.name) === k) ??
    catalog.find((c) => (c.aliases ?? []).some((a) => itemKey(a) === k))
  );
}
