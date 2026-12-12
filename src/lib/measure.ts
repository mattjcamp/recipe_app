// Pull an amount out of recipe wording that has it typed into the name:
//   "1 3/4 cups plus 2 tablespoons (226g) King Arthur Unbleached Bread Flour"
//     → quantity "1 3/4", unit "cups",
//       extra ["plus 2 tablespoons", "226g"], name "King Arthur Unbleached Bread Flour"
//   "200 g cheddar cheese (shred, 2 cups)"
//     → quantity "200", unit "g", extra ["shred, 2 cups"], name "cheddar cheese"
//   "1 1/4 cups butter, room temperature (I used salted)"
//     → quantity "1 1/4", unit "cups", extra ["room temperature", "I used salted"], name "butter"

const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d*\.\d+|\d+|[½⅓⅔¼¾⅛])`;
const QTY = String.raw`${NUM}(?:\s*(?:-|–|to)\s*${NUM})?`;
const UNIT = String.raw`(?:cups?|c|tbsps?|tbs|tablespoons?|tsps?|teaspoons?|oz|ounces?|lbs?|pounds?|g|grams?|kg|kilograms?|ml|milliliters?|l|liters?|litres?|cloves?|cans?|packages?|pkgs?|pinch(?:es)?|dash(?:es)?|sticks?|slices?|bunch(?:es)?|heads?|sprigs?|jars?|bottles?|packets?|quarts?|qt|pints?|pt)\.?`;

export type MeasureSplit = {
  quantity: string;
  unit: string;
  extra: string[];
  name: string;
};

export function splitMeasure(text: string): MeasureSplit | null {
  let s = text.trim();
  const extra: string[] = [];
  const takeParens = () => {
    let m: RegExpMatchArray | null;
    while ((m = s.match(/^\(([^)]*)\)\s*/))) {
      if (m[1].trim()) extra.push(m[1].trim());
      s = s.slice(m[0].length);
    }
  };

  takeParens();
  const q = s.match(new RegExp(`^(${QTY})\\s*`, "i"));
  if (!q) return null;
  const quantity = q[1].replace(/\s+/g, " ").trim();
  s = s.slice(q[0].length);

  let unit = "";
  const u = s.match(new RegExp(`^(${UNIT})(?=\\s|$|\\()\\s*`, "i"));
  if (u) {
    unit = u[1].replace(/\.$/, "");
    s = s.slice(u[0].length);
  }

  for (;;) {
    takeParens();
    const plus = s.match(new RegExp(`^(?:plus|\\+|and)\\s+(${QTY})\\s*(${UNIT})?(?=\\s|$|\\()\\s*`, "i"));
    if (!plus) break;
    extra.push(`plus ${[plus[1], plus[2]?.replace(/\.$/, "")].filter(Boolean).join(" ")}`);
    s = s.slice(plus[0].length);
  }
  takeParens();
  s = s.replace(/^of\s+/i, "");

  // Anything after the first comma (outside brackets) and inline "(…)"
  // asides are detail, not name.
  let depth = 0;
  let comma = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") depth = Math.max(0, depth - 1);
    else if (s[i] === "," && depth === 0) {
      comma = i;
      break;
    }
  }
  let tail = "";
  if (comma !== -1) {
    tail = s.slice(comma + 1).trim();
    s = s.slice(0, comma);
  }
  s = s.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    if (inner.trim()) extra.push(inner.trim());
    return " ";
  });
  if (tail) extra.push(tail);
  const name = s.replace(/\s+/g, " ").trim();
  return { quantity, unit, extra, name };
}

const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(?<=..)s$/, "");

// The recipe note to keep when a line is linked to `itemName`: the measurement
// asides plus any words of the name that the catalog item doesn't already say
// ("King Arthur Unbleached", "chopped fresh").
export function noteFromSplit(split: MeasureSplit, itemName: string): string {
  // "instant yeast or active dry yeast": keep the alternative as written.
  if (/\s(or|and\/or)\s/i.test(split.name)) {
    return [...split.extra, split.name].filter((p) => p.trim()).join("; ");
  }
  const itemWords = new Set(itemName.split(/\s+/).map(norm));
  const leftover = split.name
    .split(/\s+/)
    .filter((w) => w && !itemWords.has(norm(w)))
    .join(" ");
  return [...split.extra, leftover].filter((p) => p.trim()).join("; ");
}
