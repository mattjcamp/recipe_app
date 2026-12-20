// How much of an item to buy, for the shopping list.
//
// A list row holds one `quantity` (numeric) and one `unit` (text). Amounts in
// the same unit add up ("2 cans" + "2 cans" = "4 cans", "1 tbsp" +
// "2 tablespoons" = "3 tbsp"). Amounts in different units can't be added
// without guessing at conversions, so they're kept side by side as text in
// `unit` with `quantity` left null: "2 cans + 1 cup".

import { formatQuantity, parseQuantity } from "@/lib/quantity";

export type AmountPart = { qty: number; unit: string };

// Spellings of one unit that should add up together. Anything not listed is
// compared by its lowercase, singular form ("can"/"cans", "bunch"/"bunches").
const UNIT_ALIASES: Record<string, string> = {
  c: "cup",
  tablespoon: "tbsp",
  tbs: "tbsp",
  tbl: "tbsp",
  T: "tbsp",
  teaspoon: "tsp",
  t: "tsp",
  ounce: "oz",
  pound: "lb",
  gram: "g",
  kilogram: "kg",
  milliliter: "ml",
  millilitre: "ml",
  liter: "l",
  litre: "l",
  package: "pkg",
  quart: "qt",
  pint: "pt",
};

export function unitKey(unit: string | null | undefined): string {
  let u = (unit ?? "").trim().replace(/\.$/, "");
  if (!u) return "";
  // "T" (tablespoon) vs "t" (teaspoon) is the one place case matters.
  if (u === "T" || u === "t") return UNIT_ALIASES[u];
  u = u.toLowerCase();
  if (UNIT_ALIASES[u]) return UNIT_ALIASES[u];
  const singular = u.endsWith("es") && /(ch|sh|x|s)es$/.test(u)
    ? u.slice(0, -2)
    : u.endsWith("s") && u.length > 2 && !u.endsWith("ss")
      ? u.slice(0, -1)
      : u;
  return UNIT_ALIASES[singular] ?? singular;
}

// Words that stay as they are after a number: abbreviations, and "dozen".
const NO_PLURAL = new Set([
  "c", "tbsp", "tbs", "tsp", "oz", "lb", "lbs", "g", "kg", "ml", "l", "pkg",
  "qt", "pt", "dozen",
]);

// "can" → "cans", "pinch" → "pinches"; anything else is left alone.
function plural(unit: string): string {
  const u = unit.trim();
  if (!/^[a-z]+$/i.test(u) || NO_PLURAL.has(u.toLowerCase()) || /s$/i.test(u)) return u;
  return /(ch|sh|x)$/i.test(u) ? `${u}es` : `${u}s`;
}

// Add one part to a list of parts, merging with a part in the same unit.
export function addPart(parts: AmountPart[], part: AmountPart): AmountPart[] {
  const key = unitKey(part.unit);
  const i = parts.findIndex((p) => unitKey(p.unit) === key);
  if (i === -1) return [...parts, { ...part }];
  const next = [...parts];
  const qty = next[i].qty + part.qty;
  next[i] = { qty, unit: qty > 1 ? plural(next[i].unit) : next[i].unit };
  return next;
}

// Read a list row's quantity/unit back into parts.
export function partsOf(quantity: number | null, unit: string | null): AmountPart[] {
  if (quantity != null) return [{ qty: Number(quantity), unit: (unit ?? "").trim() }];
  const text = (unit ?? "").trim();
  if (!/\d/.test(text)) return []; // a bare unit ("cans") is no amount yet
  const parts: AmountPart[] = [];
  for (const piece of text.split(/\s+\+\s+/)) {
    const m = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d*\.?\d+)\s*(.*)$/.exec(piece.trim());
    const qty = m ? parseQuantity(m[1]) : null;
    if (qty == null) return []; // not something we wrote; leave it alone
    parts.push({ qty, unit: m![2].trim() });
  }
  return parts;
}

function partText(p: AmountPart): string {
  return [formatQuantity(p.qty), p.unit].filter(Boolean).join(" ");
}

// Turn parts into the row's quantity/unit columns.
export function toColumns(parts: AmountPart[]): {
  quantity: number | null;
  unit: string | null;
} {
  if (parts.length === 0) return { quantity: null, unit: null };
  if (parts.length === 1)
    return { quantity: Math.round(parts[0].qty * 1000) / 1000, unit: parts[0].unit || null };
  return { quantity: null, unit: parts.map(partText).join(" + ") };
}

// What the shopping list shows next to an item: "4 cans", "2", "2 cans + 1 cup".
export function formatAmount(quantity: number | null, unit: string | null): string {
  return partsOf(quantity, unit).map(partText).join(" + ");
}
