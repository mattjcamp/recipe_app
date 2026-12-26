// Unit prices for the catalog price log (item_prices table).
//
// A price entry is "store, $price for <size> <unit>". To compare ShopRite's
// 16.9 fl oz bottle with the local shop's 1 L tin, every size is converted to
// one base unit per kind of measure, and the price divided by it:
//   weight → $/oz  (or $/lb when the item is bought by the pound or kilo)
//   volume → $/fl oz
//   area   → $/sq ft (foil, plastic wrap, parchment)
//   count  → $/each
// Different kinds of measure can't be compared with each other, so an item is ranked
// within the kind of measure most of its entries use.

export type Dimension = "weight" | "volume" | "area" | "count";

type UnitDef = { label: string; dim: Dimension; toBase: number };

// toBase: how many base units (oz, fl oz, sq ft, each) one of this unit holds.
const UNITS: Record<string, UnitDef> = {
  oz: { label: "oz", dim: "weight", toBase: 1 },
  lb: { label: "lb", dim: "weight", toBase: 16 },
  g: { label: "g", dim: "weight", toBase: 1 / 28.349523125 },
  kg: { label: "kg", dim: "weight", toBase: 1000 / 28.349523125 },
  "fl oz": { label: "fl oz", dim: "volume", toBase: 1 },
  ml: { label: "ml", dim: "volume", toBase: 1 / 29.5735295625 },
  l: { label: "L", dim: "volume", toBase: 1000 / 29.5735295625 },
  cup: { label: "cup", dim: "volume", toBase: 8 },
  pt: { label: "pt", dim: "volume", toBase: 16 },
  qt: { label: "qt", dim: "volume", toBase: 32 },
  gal: { label: "gal", dim: "volume", toBase: 128 },
  "sq ft": { label: "sq ft", dim: "area", toBase: 1 },
  each: { label: "each", dim: "count", toBase: 1 },
};

// What the size dropdown offers, in this order.
export const PRICE_UNITS: { value: string; label: string }[] = [
  "oz", "lb", "g", "kg", "fl oz", "ml", "l", "qt", "gal", "sq ft", "each",
].map((value) => ({ value, label: UNITS[value].label }));

const ALIASES: Record<string, string> = {
  ounce: "oz", ounces: "oz", "oz.": "oz",
  lbs: "lb", pound: "lb", pounds: "lb",
  gram: "g", grams: "g", gr: "g",
  kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg",
  floz: "fl oz", "fl. oz": "fl oz", "fl. oz.": "fl oz", "fluid ounce": "fl oz", "fluid ounces": "fl oz",
  milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml",
  liter: "l", liters: "l", litre: "l", litres: "l", ltr: "l",
  cups: "cup", pint: "pt", pints: "pt", quart: "qt", quarts: "qt", gallon: "gal", gallons: "gal",
  sqft: "sq ft", "sq. ft": "sq ft", "sq. ft.": "sq ft", "sq ft.": "sq ft", "sq feet": "sq ft", "sq. feet": "sq ft",
  "square foot": "sq ft", "square feet": "sq ft", "ft²": "sq ft", ft2: "sq ft", sf: "sq ft",
  ea: "each", ct: "each", count: "each", pc: "each", pcs: "each", piece: "each", pieces: "each",
};

// Canonical unit key ("fl oz", "l", "each"…) or null if it isn't one we know.
export function normalizePriceUnit(raw: string | null | undefined): string | null {
  const u = (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!u) return null;
  if (UNITS[u]) return u;
  return ALIASES[u] ?? null;
}

export function unitLabel(unit: string | null | undefined): string {
  const key = normalizePriceUnit(unit);
  return key ? UNITS[key].label : (unit ?? "");
}

export type PriceEntry = {
  id: string;
  store: string;
  price: number;
  size: number | null;
  unit: string | null;
  seen_on: string; // yyyy-mm-dd
  notes: string | null;
  created_at: string;
};

export type Priced = PriceEntry & {
  dim: Dimension | null;
  perBase: number | null; // dollars per oz / fl oz / sq ft / each
};

export function withUnitPrice(e: PriceEntry): Priced {
  const key = normalizePriceUnit(e.unit);
  const size = e.size != null ? Number(e.size) : null;
  if (!key || !size || size <= 0) return { ...e, dim: null, perBase: null };
  const def = UNITS[key];
  return { ...e, dim: def.dim, perBase: Number(e.price) / (size * def.toBase) };
}

export type Basis = { dim: Dimension; label: string; factor: number };

// How unit prices are shown for an item: one basis per kind of measure.
export function basisFor(dim: Dimension, entries: Priced[]): Basis {
  if (dim === "weight") {
    const byPound = entries.some(
      (e) => e.dim === "weight" && ["lb", "kg"].includes(normalizePriceUnit(e.unit) ?? ""),
    );
    return byPound ? { dim, label: "lb", factor: 16 } : { dim, label: "oz", factor: 1 };
  }
  if (dim === "volume") return { dim, label: "fl oz", factor: 1 };
  if (dim === "area") return { dim, label: "sq ft", factor: 1 };
  return { dim, label: "each", factor: 1 };
}

export function formatMoney(n: number): string {
  return `$${n.toFixed(2)}`;
}

// "$0.53/fl oz"; three decimals under 10¢ so cheap staples still differ.
export function formatUnitPrice(perBase: number, basis: Basis): string {
  const v = perBase * basis.factor;
  const s = v < 0.1 ? v.toFixed(3) : v.toFixed(2);
  return `$${s}/${basis.label}`;
}

function newestFirst(a: PriceEntry, b: PriceEntry) {
  return b.seen_on.localeCompare(a.seen_on) || b.created_at.localeCompare(a.created_at);
}

export type StoreRow = {
  store: string;
  latest: Priced; // the store's most recent comparable price
  best: boolean;
  /** How much more than the best, as a fraction (0.25 = 25% more). */
  overBest: number;
};

export type Comparison = {
  basis: Basis | null;
  stores: StoreRow[]; // cheapest first
  /** Entries that can't be ranked: no size, unknown unit, or another measure. */
  unranked: Priced[];
  /** Weight and volume both used, so some can't be compared. */
  mixedMeasures: boolean;
  history: Priced[]; // every entry, newest first
};

// Rank stores by their latest unit price, within the item's main measure.
export function compareStores(entries: PriceEntry[]): Comparison {
  const priced = entries.map(withUnitPrice).sort(newestFirst);
  const counts = new Map<Dimension, number>();
  for (const e of priced) if (e.dim) counts.set(e.dim, (counts.get(e.dim) ?? 0) + 1);
  let dim: Dimension | null = null;
  for (const [d, n] of counts) if (!dim || n > (counts.get(dim) ?? 0)) dim = d;

  const basis = dim ? basisFor(dim, priced) : null;
  const latestByStore = new Map<string, Priced>();
  for (const e of priced) {
    if (e.dim !== dim || e.perBase == null) continue;
    const key = e.store.trim().toLowerCase();
    if (!latestByStore.has(key)) latestByStore.set(key, e); // newest first
  }
  const ranked = [...latestByStore.values()].sort((a, b) => a.perBase! - b.perBase!);
  const min = ranked[0]?.perBase ?? 0;
  const stores: StoreRow[] = ranked.map((e) => ({
    store: e.store,
    latest: e,
    best: ranked.length > 1 && e.perBase === min,
    overBest: min > 0 ? e.perBase! / min - 1 : 0,
  }));

  // Stores with no comparable price: show their newest entry, unranked.
  const unranked: Priced[] = [];
  const seen = new Set(latestByStore.keys());
  for (const e of priced) {
    const key = e.store.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unranked.push(e);
  }

  return {
    basis,
    stores,
    unranked,
    mixedMeasures: counts.has("weight") && counts.has("volume"),
    history: priced,
  };
}
