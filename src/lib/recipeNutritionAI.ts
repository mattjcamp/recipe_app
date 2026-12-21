// Estimate a recipe's nutrition with Claude.
//
// Server-only: reads ANTHROPIC_API_KEY (shared with recipe generation). The
// caller saves the result on recipes.nutrition so the API is called once per
// recipe, not every time the recipe is opened.

import Anthropic from "@anthropic-ai/sdk";
import { aiRecipesConfigured, apiKey } from "./recipeGenerate";
import {
  ingredientsSignature,
  readNutrition,
  type RecipeNutrition,
} from "./recipeNutrition";

const MODEL = "claude-opus-5-5";

export type NutritionInput = {
  title: string;
  notes: string | null;
  instructions: string;
  ingredients: {
    free_text: string | null;
    quantity: string | null;
    unit: string | null;
    note: string | null;
    is_heading: boolean;
  }[];
};

export type NutritionResult =
  | { ok: true; nutrition: RecipeNutrition }
  | { ok: false; message: string };

const VALUES_SCHEMA = {
  type: "object",
  properties: {
    calories: { type: "number" },
    protein_g: { type: "number" },
    carbs_g: { type: "number" },
    fat_g: { type: "number" },
    saturated_fat_g: { type: "number" },
    fiber_g: { type: "number" },
    sugar_g: { type: "number" },
    sodium_mg: { type: "number" },
  },
  required: [
    "calories",
    "protein_g",
    "carbs_g",
    "fat_g",
    "saturated_fat_g",
    "fiber_g",
    "sugar_g",
    "sodium_mg",
  ],
  additionalProperties: false,
} as const;

const NUTRITION_SCHEMA = {
  type: "object",
  properties: {
    servings: { type: "number" },
    servings_basis: { type: "string" },
    total: VALUES_SCHEMA,
    assumptions: { type: "string" },
  },
  required: ["servings", "servings_basis", "total", "assumptions"],
  additionalProperties: false,
} as const;

const SYSTEM = `You estimate nutrition for recipes in a family's recipe app. You get one recipe: its title, ingredient list, steps and notes. Return the nutrition for the WHOLE recipe as written, in the JSON format given.

How to estimate:
- Work ingredient by ingredient from standard nutrition references (USDA FoodData Central style values), then add them up. Use the amounts given; convert volumes to weights sensibly.
- For "to taste" or unmeasured seasonings, assume a typical home amount (e.g. salt: about 1 tsp for a family-size dish) and say so in assumptions.
- Count only what is eaten. Leave out things that are discarded (bay leaves, marinade poured off, deep-frying oil beyond what is absorbed, bones) and say how you handled them.
- For items counted by number ("2 carrots", "1 onion"), assume a medium size.
- An ingredient with no amount that isn't a seasoning: assume a typical amount for this dish.
- total: calories (kcal), protein_g, carbs_g (total carbohydrate), fat_g, saturated_fat_g, fiber_g, sugar_g (total sugars), sodium_mg — all for the whole recipe, as plain numbers.

servings:
- If the recipe states a yield ("Serves 4", "Makes 24 cookies", "4 servings"), use it. For pieces (cookies, muffins), servings is the number of pieces.
- Otherwise pick a sensible number of servings from the amounts.
- servings_basis: a few words on where the number came from, e.g. "Notes say serves 4", "Makes 24 cookies", "Estimated from amounts".

assumptions: two to four short Markdown bullets ("- ") with the assumptions that matter most to the numbers. Keep it brief.`;

function formatRecipe(r: NutritionInput): string {
  const ings = r.ingredients
    .map((i) => {
      if (i.is_heading) return `# ${i.free_text ?? ""}`;
      const measure = [i.quantity, i.unit].filter(Boolean).join(" ");
      let line = `- ${i.free_text ?? ""}`;
      if (measure) line += `, ${measure}`;
      if (i.note) line += ` (${i.note})`;
      return line;
    })
    .join("\n");
  return [
    `Title: ${r.title}`,
    `Ingredients:\n${ings || "(none listed)"}`,
    `Steps:\n${r.instructions.slice(0, 6000) || "(none listed)"}`,
    `Notes:\n${(r.notes ?? "").slice(0, 2000) || "(none)"}`,
  ].join("\n\n");
}

export async function estimateNutrition(
  recipe: NutritionInput,
): Promise<NutritionResult> {
  if (!aiRecipesConfigured()) {
    return {
      ok: false,
      message:
        "AI features aren't set up yet. Add ANTHROPIC_API_KEY to the app's environment variables and redeploy.",
    };
  }
  if (!recipe.ingredients.some((i) => !i.is_heading && (i.free_text ?? "").trim())) {
    return { ok: false, message: "Add some ingredients first." };
  }

  const client = new Anthropic({ apiKey: apiKey() });
  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If Claude Opus 5.5 declines, the API retries on a fallback model
      // within the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: NUTRITION_SCHEMA },
      },
      system: SYSTEM,
      messages: [{ role: "user", content: formatRecipe(recipe) }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      console.error("Claude API key rejected", error.message);
      return {
        ok: false,
        message:
          "The Claude API key was rejected. Check ANTHROPIC_API_KEY (Claude API keys start \"sk-ant-api\").",
      };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { ok: false, message: "Claude is busy right now. Wait a moment and try again." };
    }
    if (error instanceof Anthropic.APIError) {
      console.error("Nutrition estimate failed", error.status, error.message);
      return {
        ok: false,
        message: `Claude couldn't work out the nutrition (error ${error.status ?? "unknown"}). Try again.`,
      };
    }
    console.error("Nutrition estimate failed", error);
    return { ok: false, message: "Couldn't reach Claude. Check your connection and try again." };
  }

  if (response.stop_reason === "refusal") {
    return { ok: false, message: "Claude declined to estimate this recipe." };
  }
  if (response.stop_reason === "max_tokens") {
    return { ok: false, message: "Claude's answer was cut off. Try again." };
  }

  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const base = readNutrition(parsed);
  if (!base || base.total.calories <= 0) {
    return { ok: false, message: "Claude's answer didn't come back as nutrition. Try again." };
  }
  return {
    ok: true,
    nutrition: {
      ...base,
      servings_basis: base.servings_basis.trim(),
      assumptions: base.assumptions.trim(),
      ingredients_signature: ingredientsSignature(recipe.ingredients),
      model: response.model || MODEL,
      calculated_at: new Date().toISOString(),
    },
  };
}
