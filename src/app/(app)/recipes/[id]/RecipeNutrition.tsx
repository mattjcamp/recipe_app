"use client";

import { useState } from "react";
import Spinner from "@/components/Spinner";
import SimpleMarkdown from "@/components/SimpleMarkdown";
import type { RecipeIngredient } from "@/lib/database.types";
import {
  NUTRITION_ROWS,
  formatNutrient,
  ingredientsSignature,
  readNutrition,
  type RecipeNutrition as Nutrition,
} from "@/lib/recipeNutrition";
import { calculateRecipeNutrition } from "../actions";

// Calories and macros for the whole recipe and per serving, estimated by
// Claude on request and saved on the recipe so it isn't recalculated every
// time the recipe is opened. Shows the saved table offline too.
export default function RecipeNutrition({
  recipeId,
  saved,
  ings,
  online,
  onSaved,
}: {
  recipeId: string;
  saved: unknown;
  ings: RecipeIngredient[];
  online: boolean;
  onSaved: (nutrition: Nutrition) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nutrition = readNutrition(saved);

  if (!nutrition && !online) return null;

  async function calculate() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await calculateRecipeNutrition(recipeId);
      if (result.ok) onSaved(result.nutrition);
      else setError(result.message);
    } catch {
      setError("Couldn't reach the app. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const hasIngredients = ings.some((i) => !i.is_heading && (i.free_text ?? "").trim());
  const stale =
    !!nutrition &&
    ings.length > 0 &&
    nutrition.ingredients_signature !== ingredientsSignature(ings);

  const button = online && (
    <button
      type="button"
      onClick={calculate}
      disabled={busy || !hasIngredients}
      className={
        nutrition
          ? "inline-flex items-center gap-1.5 text-sm font-medium text-violet-700 hover:underline disabled:opacity-50"
          : "inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 py-2 font-medium text-white hover:bg-violet-700 disabled:opacity-50"
      }
    >
      {busy && <Spinner />}
      {busy
        ? "Working out the nutrition…"
        : nutrition
          ? "Recalculate"
          : "✨ Calculate nutrition"}
    </button>
  );

  return (
    <section className="mb-6">
      <h2 className="mb-2 font-semibold">Nutrition</h2>

      {!nutrition ? (
        <div className="flex flex-col gap-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
          <p className="text-sm text-violet-900">
            Have Claude estimate the calories, protein, carbs and fat for the whole
            recipe and per serving. The result is saved with the recipe.
          </p>
          {button}
          {!hasIngredients && (
            <p className="text-xs text-violet-800/80">Add ingredients first.</p>
          )}
        </div>
      ) : (
        <>
          {stale && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              ⚠ The ingredients have changed since this was calculated.
              {online ? " Recalculate to update it." : ""}
            </div>
          )}
          <NutritionTable nutrition={nutrition} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Estimated by Claude
              {nutrition.calculated_at &&
                ` on ${new Date(nutrition.calculated_at).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}`}
              . Values are approximate.
            </span>
            {button}
          </div>
          {nutrition.assumptions && (
            <details className="mt-2 text-sm text-slate-600">
              <summary className="cursor-pointer text-xs font-medium text-slate-500">
                What Claude assumed
              </summary>
              <div className="mt-1">
                <SimpleMarkdown text={nutrition.assumptions} />
              </div>
            </details>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}

function NutritionTable({ nutrition }: { nutrition: Nutrition }) {
  const servings = nutrition.servings;
  const servingsLabel = Number.isInteger(servings)
    ? String(servings)
    : String(Math.round(servings * 10) / 10);
  return (
    <>
      <p className="mb-2 text-sm text-slate-600">
        Serves {servingsLabel}
        {nutrition.servings_basis && (
          <span className="text-slate-400"> · {nutrition.servings_basis}</span>
        )}
      </p>
      <div className="overflow-hidden rounded-lg border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium"></th>
            <th className="px-3 py-2 text-right font-medium">Per serving</th>
            <th className="px-3 py-2 text-right font-medium">Whole recipe</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {NUTRITION_ROWS.map((row) => {
            const total = nutrition.total[row.key];
            return (
              <tr key={row.key}>
                <td
                  className={`px-3 py-1.5 ${
                    row.indent ? "pl-6 text-slate-500" : "font-medium text-slate-700"
                  }`}
                >
                  {row.label}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                  {formatNutrient(total / servings, row.unit)}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums text-slate-600">
                  {formatNutrient(total, row.unit)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </>
  );
}
