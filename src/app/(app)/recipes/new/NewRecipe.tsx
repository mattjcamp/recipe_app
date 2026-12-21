"use client";

import type { CategoryInfo } from "@/lib/recipeCategories";
import { useState } from "react";
import RecipeForm from "@/components/RecipeForm";
import type { PickerItem } from "@/components/ItemPicker";
import type { GeneratedRecipe } from "@/lib/recipeGenerate";
import { createRecipe, generateRecipeWithAI } from "../actions";

// New-recipe screen: the blank form, plus an optional "Create with AI" panel
// that drafts the fields from a short prompt for the user to review.
export default function NewRecipe({
  catalog,
  categoryList,
  aiEnabled,
}: {
  catalog: PickerItem[];
  categoryList: CategoryInfo[];
  aiEnabled: boolean;
}) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<GeneratedRecipe | null>(null);
  // Bumped on each new draft so the form remounts with the new defaults.
  const [version, setVersion] = useState(0);

  async function onGenerate(e: React.FormEvent) {
    e.preventDefault();
    const p = prompt.trim();
    if (!p || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await generateRecipeWithAI(p);
      if (result.ok) {
        setDraft(result.recipe);
        setVersion((v) => v + 1);
      } else {
        setError(result.message);
      }
    } catch {
      setError("Couldn't create the recipe. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {aiEnabled && (
        <form
          onSubmit={onGenerate}
          className="flex flex-col gap-2 rounded-lg border border-violet-200 bg-violet-50 p-3"
        >
          <label htmlFor="ai-prompt" className="text-sm font-medium text-violet-900">
            ✨ Create with AI
          </label>
          <p className="text-xs text-violet-800/80">
            Name a dish and Claude will draft the ingredients and steps for you to
            review. Add details if you like: servings, diet, what you have on hand.
          </p>
          <input
            id="ai-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={1000}
            autoComplete="off"
            placeholder="Chicken soup"
            className="rounded-lg border border-violet-200 bg-white px-3 py-2"
          />
          <button
            disabled={busy || !prompt.trim()}
            className="rounded-lg bg-violet-600 px-3 py-2 font-medium text-white hover:bg-violet-700 disabled:opacity-50"
          >
            {busy
              ? "Writing your recipe…"
              : draft
                ? "Create a new draft"
                : "Create recipe"}
          </button>
          {busy && (
            <p className="text-xs text-violet-800/80">
              This usually takes 20 to 40 seconds.
            </p>
          )}
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
        </form>
      )}

      {draft && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Drafted by AI. Check the amounts and steps, edit anything you like, then
          save.
        </p>
      )}

      <form key={version} action={createRecipe} className="flex flex-col gap-3">
        <RecipeForm
          defaults={
            draft
              ? {
                  title: draft.title,
                  categories: draft.category ? [draft.category] : [],
                  instructions: draft.instructions,
                  notes: draft.notes,
                }
              : undefined
          }
          ingredientRows={draft?.ingredients ?? []}
          catalog={catalog}
          categoryList={categoryList}
        />
        <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
          Save recipe
        </button>
      </form>
    </div>
  );
}
