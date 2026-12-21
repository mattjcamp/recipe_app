// Draft a recipe with Claude from a short prompt ("Chicken soup").
//
// Server-only: reads ANTHROPIC_API_KEY. The result has the same shape as an
// imported recipe so the new-recipe screen can drop it into RecipeForm for
// the user to review before anything is saved.

import Anthropic from "@anthropic-ai/sdk";
import { findItem, type CatalogLike } from "./itemKey";

export type GeneratedIngredientRow = {
  ingredient_id: string | null;
  name: string;
  quantity: string;
  unit: string;
  note: string;
  is_heading: boolean;
};

export type GeneratedRecipe = {
  title: string;
  category: string;
  notes: string;
  instructions: string;
  ingredients: GeneratedIngredientRow[];
};

// A recipe the family already saved, shown to Claude as a style example.
export type ExampleRecipe = {
  title: string;
  category: string | null;
  description: string | null;
  instructions: string | null;
  ingredients: {
    free_text: string;
    quantity: string | null;
    unit: string | null;
    note: string | null;
    is_heading: boolean;
  }[];
};

export type GenerateResult =
  | { ok: true; recipe: GeneratedRecipe }
  | { ok: false; message: string };

const MODEL = "claude-opus-5-5";

const RECIPE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    category: { type: "string" },
    notes: { type: "string" },
    ingredients: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          quantity: { type: "string" },
          unit: { type: "string" },
          note: { type: "string" },
          is_heading: { type: "boolean" },
        },
        required: ["name", "quantity", "unit", "note", "is_heading"],
        additionalProperties: false,
      },
    },
    instructions: { type: "string" },
  },
  required: ["title", "category", "notes", "ingredients", "instructions"],
  additionalProperties: false,
} as const;

const CONVENTIONS = `You write recipes for a family's recipe app. The person gives you a dish name, sometimes with extra wishes (servings, diet, what they have on hand). Write one good, home-cookable recipe for it and return it in the JSON format given.

House conventions:
- title: the dish name in Title Case, short (e.g. "Chicken Noodle Soup"). No "Easy", "Best" or other filler.
- category: one short word or two, like Dinner, Lunch, Breakfast, Soup, Side, Dessert, Baking, Snack, Drink. Prefer one of the family's existing categories when one fits.
- ingredients: one row per ingredient, in the order they're used.
  - name: the item as it would appear on a grocery list, with no amount or preparation ("Chicken thighs", "Yellow onion", "Carrots", "Kosher salt"). When the family's Item Catalog has a matching item, use the catalog name exactly as written.
  - quantity: just the amount, as a number or fraction ("2", "1/2", "1 1/2"). Empty when it's "to taste".
  - unit: a short unit ("cup", "tbsp", "tsp", "lb", "oz", "g", "clove", "can", "pinch"). Empty for whole items counted by number (e.g. 2 carrots).
  - note: preparation or detail ("diced", "boneless, skinless", "plus more to taste"). Empty if none.
  - is_heading: true only for a section heading row, used when the recipe has distinct parts ("For the sauce", "For the topping"). A heading row has only a name; leave quantity, unit and note empty. Don't add headings for a simple one-part recipe.
- instructions: Markdown. One step per bullet ("- "), each a clear action in a sentence or two. Use "# Heading" lines only to split clearly separate parts, matching the ingredient headings. Put oven temperatures and key times in **bold**. Use US units and Fahrenheit, with Celsius in parentheses for oven temperatures.
- notes: short Markdown: first a line like "Serves 4 · About 1 hour", then a few bullets with tips, substitutions or make-ahead/storage advice. Keep it brief.
Use US customary measurements unless asked otherwise.`;

function formatExample(r: ExampleRecipe): string {
  const ingredients = r.ingredients
    .map((i) => {
      if (i.is_heading) return `# ${i.free_text}`;
      const measure = [i.quantity, i.unit].filter(Boolean).join(" ");
      let line = `- ${i.free_text}`;
      if (measure) line += `, ${measure}`;
      if (i.note) line += ` (${i.note})`;
      return line;
    })
    .join("\n");
  return [
    `Title: ${r.title}`,
    `Category: ${r.category ?? ""}`,
    `Ingredients:\n${ingredients}`,
    `Instructions:\n${(r.instructions ?? "").slice(0, 3000)}`,
    `Notes:\n${(r.description ?? "").slice(0, 1000)}`,
  ].join("\n");
}

function buildSystem(
  catalog: CatalogLike[],
  categories: string[],
  examples: ExampleRecipe[],
): string {
  const parts = [CONVENTIONS];
  if (categories.length) {
    parts.push(`The family's existing categories: ${categories.join(", ")}`);
  }
  if (catalog.length) {
    parts.push(
      `The family's Item Catalog (use these exact names for matching ingredients):\n${catalog
        .map((c) => c.name)
        .join("\n")}`,
    );
  }
  if (examples.length) {
    parts.push(
      `Recipes the family has already saved, to show their style:\n\n${examples
        .map(formatExample)
        .join("\n\n---\n\n")}`,
    );
  }
  return parts.join("\n\n");
}

function str(x: unknown): string {
  return typeof x === "string" ? x.trim() : "";
}

// Validate the model's JSON and turn it into form-ready rows, linking each
// ingredient to the Item Catalog when its name matches.
function toRecipe(raw: unknown, catalog: CatalogLike[]): GeneratedRecipe | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const title = str(o.title);
  if (!title) return null;
  const rows = Array.isArray(o.ingredients) ? o.ingredients : [];
  const ingredients = rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r): GeneratedIngredientRow => {
      const name = str(r.name);
      const isHeading = r.is_heading === true;
      return {
        ingredient_id: isHeading ? null : (findItem(name, catalog)?.id ?? null),
        name,
        quantity: isHeading ? "" : str(r.quantity),
        unit: isHeading ? "" : str(r.unit),
        note: isHeading ? "" : str(r.note),
        is_heading: isHeading,
      };
    })
    .filter((r) => r.name);
  return {
    title,
    category: str(o.category),
    notes: str(o.notes),
    instructions: str(o.instructions),
    ingredients,
  };
}

// The key as pasted into the hosting dashboard, minus stray whitespace,
// quotes or a copied "ANTHROPIC_API_KEY=" prefix, which all make the API
// reject an otherwise good key.
export function apiKey(): string {
  return (process.env.ANTHROPIC_API_KEY ?? "")
    .trim()
    .replace(/^ANTHROPIC_API_KEY\s*=\s*/, "")
    .replace(/^["']|["']$/g, "")
    .trim();
}

export function aiRecipesConfigured(): boolean {
  return !!apiKey();
}

export async function generateRecipe(
  prompt: string,
  context: {
    catalog: CatalogLike[];
    categories: string[];
    examples: ExampleRecipe[];
  },
): Promise<GenerateResult> {
  if (!aiRecipesConfigured()) {
    return {
      ok: false,
      message:
        "AI recipes aren't set up yet. Add ANTHROPIC_API_KEY to the app's environment variables and redeploy.",
    };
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
        format: { type: "json_schema", schema: RECIPE_SCHEMA },
      },
      system: buildSystem(context.catalog, context.categories, context.examples),
      messages: [{ role: "user", content: prompt }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      const key = apiKey();
      console.error("Claude API key rejected", error.message);
      return {
        ok: false,
        message:
          `The Claude API key was rejected. Check ANTHROPIC_API_KEY ` +
          `(the app sees a ${key.length}-character key starting "${key.slice(0, 10)}…"; ` +
          `Claude API keys start "sk-ant-api").`,
      };
    }
    if (error instanceof Anthropic.RateLimitError) {
      return {
        ok: false,
        message: "Claude is busy right now. Wait a moment and try again.",
      };
    }
    if (error instanceof Anthropic.APIError) {
      console.error("Recipe generation failed", error.status, error.message);
      return {
        ok: false,
        message: `Claude couldn't write that recipe (error ${error.status ?? "unknown"}). Try again.`,
      };
    }
    console.error("Recipe generation failed", error);
    return {
      ok: false,
      message: "Couldn't reach Claude. Check your connection and try again.",
    };
  }

  if (response.stop_reason === "refusal") {
    return {
      ok: false,
      message: "Claude declined to write that one. Try describing the dish differently.",
    };
  }
  if (response.stop_reason === "max_tokens") {
    return {
      ok: false,
      message: "That recipe came out too long. Try a simpler request.",
    };
  }

  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const recipe = toRecipe(parsed, context.catalog);
  if (!recipe) {
    return {
      ok: false,
      message: "Claude's answer didn't come back as a recipe. Try again.",
    };
  }
  return { ok: true, recipe };
}
