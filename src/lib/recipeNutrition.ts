// Saved nutrition estimates for a recipe (recipes.nutrition).
//
// Client-safe: types and small helpers only. The Claude call that produces an
// estimate lives in recipeNutritionAI.ts (server-only).

export type NutritionValues = {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  saturated_fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
};

export type RecipeNutrition = {
  // How many servings the totals are split into, and where that number came
  // from ("Notes say Serves 4", "Estimated from amounts").
  servings: number;
  servings_basis: string;
  total: NutritionValues;
  // Short notes on what Claude assumed (sizes, brands, what was left out).
  assumptions: string;
  // ingredientsSignature() of the ingredients the estimate was made from, so
  // the screen can tell when the recipe has changed since.
  ingredients_signature: string;
  model: string;
  calculated_at: string;
};

export const NUTRITION_ROWS: {
  key: keyof NutritionValues;
  label: string;
  unit: string;
  indent?: boolean;
}[] = [
  { key: "calories", label: "Calories", unit: "" },
  { key: "protein_g", label: "Protein", unit: "g" },
  { key: "carbs_g", label: "Carbohydrates", unit: "g" },
  { key: "fiber_g", label: "Fiber", unit: "g", indent: true },
  { key: "sugar_g", label: "Sugar", unit: "g", indent: true },
  { key: "fat_g", label: "Fat", unit: "g" },
  { key: "saturated_fat_g", label: "Saturated fat", unit: "g", indent: true },
  { key: "sodium_mg", label: "Sodium", unit: "mg" },
];

type IngredientLike = {
  free_text: string | null;
  quantity: string | null;
  unit: string | null;
  note: string | null;
  is_heading: boolean;
};

// A short fingerprint of a recipe's ingredient list. Same on server and
// client; any change to an ingredient's name, amount, unit or note changes it.
export function ingredientsSignature(ings: IngredientLike[]): string {
  const text = ings
    .filter((i) => !i.is_heading)
    .map((i) =>
      [i.free_text, i.quantity, i.unit, i.note]
        .map((s) => (s ?? "").trim().toLowerCase())
        .join("|"),
    )
    .join("\n");
  // djb2: plenty for "did this change", no crypto needed.
  let h = 5381;
  for (let k = 0; k < text.length; k++) {
    h = ((h << 5) + h + text.charCodeAt(k)) | 0;
  }
  return `${ings.length}-${(h >>> 0).toString(36)}`;
}

// Round for display: whole numbers, except small gram amounts keep a decimal.
export function formatNutrient(value: number, unit: string): string {
  if (!Number.isFinite(value)) return "–";
  const rounded =
    unit === "g" && Math.abs(value) < 10
      ? Math.round(value * 10) / 10
      : Math.round(value);
  return `${rounded.toLocaleString("en-US")}${unit ? ` ${unit}` : ""}`;
}

// Parse a stored value defensively: older or hand-edited rows may be partial.
export function readNutrition(raw: unknown): RecipeNutrition | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const t = o.total as Record<string, unknown> | undefined;
  if (!t || typeof t !== "object") return null;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const servings = num(o.servings);
  return {
    servings: servings > 0 ? servings : 1,
    servings_basis: typeof o.servings_basis === "string" ? o.servings_basis : "",
    total: {
      calories: num(t.calories),
      protein_g: num(t.protein_g),
      carbs_g: num(t.carbs_g),
      fat_g: num(t.fat_g),
      saturated_fat_g: num(t.saturated_fat_g),
      fiber_g: num(t.fiber_g),
      sugar_g: num(t.sugar_g),
      sodium_mg: num(t.sodium_mg),
    },
    assumptions: typeof o.assumptions === "string" ? o.assumptions : "",
    ingredients_signature:
      typeof o.ingredients_signature === "string" ? o.ingredients_signature : "",
    model: typeof o.model === "string" ? o.model : "",
    calculated_at: typeof o.calculated_at === "string" ? o.calculated_at : "",
  };
}
