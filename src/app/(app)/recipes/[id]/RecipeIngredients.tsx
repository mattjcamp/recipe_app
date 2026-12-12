"use client";

import { useState } from "react";
import type { RecipeIngredient } from "@/lib/database.types";
import { scaleQuantityText } from "@/lib/quantity";
import { itemKey } from "@/lib/itemKey";

const THIRD = 1 / 3;
const FACTORS = [THIRD, 0.5, 1, 1.5, 2, 3];

function label(f: number) {
  if (Math.abs(f - THIRD) < 1e-6) return "⅓×";
  if (f === 0.5) return "½×";
  if (f === 1.5) return "1½×";
  return `${f}×`;
}

// Custom scaling is entered as a percentage change: +25 → 1.25×, -40 → 0.6×.
// Anything at or below -100% would zero out (or invert) quantities, so it's
// rejected.
function parsePercent(raw: string): number | null {
  const s = raw.trim().replace(/%$/, "").replace(/^\+/, "");
  if (!s || !/^-?\d*\.?\d+$/.test(s)) return null;
  const pct = parseFloat(s);
  if (!isFinite(pct) || pct <= -100) return null;
  return 1 + pct / 100;
}

function formatFactor(f: number) {
  return `${Math.round(f * 1000) / 1000}×`;
}

export default function RecipeIngredients({
  ings,
  names = {},
}: {
  ings: RecipeIngredient[];
  names?: Record<string, string>; // catalog item id → its name
}) {
  const [preset, setPreset] = useState(1);
  const [custom, setCustom] = useState("");

  const customFactor = parsePercent(custom);
  const customActive = custom.trim() !== "";
  const customInvalid = customActive && customFactor === null;
  // An invalid custom entry falls back to the selected preset so the list
  // never shows garbage while the user is mid-typing (e.g. just "-").
  const factor = customFactor ?? preset;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-1">
        <span className="mr-1 text-xs uppercase tracking-wide text-slate-400">
          Scale
        </span>
        {FACTORS.map((f) => (
          <button
            key={f}
            onClick={() => {
              setPreset(f);
              setCustom("");
            }}
            className={`rounded-lg border px-3 py-2 text-sm font-medium sm:px-2.5 sm:py-1 ${
              customFactor === null && preset === f
                ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                : "border-slate-300 text-slate-600 hover:bg-slate-50"
            }`}
          >
            {label(f)}
          </button>
        ))}
        <label className="ml-1 flex items-center gap-1 text-sm text-slate-600">
          <span className="sr-only">Custom scale percentage</span>
          <input
            type="number"
            step="any"
            min={-99.9}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="±%"
            aria-invalid={customInvalid}
            className={`w-20 rounded-lg border px-2 py-2 text-sm sm:py-1 ${
              customFactor !== null
                ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                : customInvalid
                  ? "border-red-400 text-red-600"
                  : "border-slate-300"
            }`}
          />
          <span>%</span>
          {customFactor !== null && (
            <span className="text-xs text-emerald-700">
              = {formatFactor(customFactor)}
            </span>
          )}
          {customInvalid && (
            <span className="text-xs text-red-600">must be above -100</span>
          )}
        </label>
      </div>

      <div className="flex flex-col gap-1 text-slate-700">
        {ings.map((ing) => {
          if (ing.is_heading) {
            return (
              <h3
                key={ing.id}
                className="mt-3 text-sm font-semibold uppercase tracking-wide text-slate-500 first:mt-0"
              >
                {ing.free_text}
              </h3>
            );
          }
          const qty = scaleQuantityText(ing.quantity, factor);
          const measure = [qty, ing.unit].filter(Boolean).join(" ");
          return (
            <div key={ing.id} className="pl-1">
              •{" "}
              {!ing.ingredient_id && !ing.made_here && (
                <span
                  className="text-amber-500"
                  title="Not linked to a catalog item"
                  aria-label="Not linked to a catalog item"
                >
                  ⚠{" "}
                </span>
              )}
              {(ing.ingredient_id && names[ing.ingredient_id]) || ing.free_text}
              {measure && `, ${measure}`}
              {/* Safety net: a linked line whose amount lives only in its
                  wording still shows that wording, so nothing is hidden. */}
              {ing.ingredient_id &&
                names[ing.ingredient_id] &&
                !measure &&
                !ing.note &&
                itemKey(ing.free_text) !== itemKey(names[ing.ingredient_id]) && (
                  <span className="text-slate-400"> — {ing.free_text}</span>
                )}
              {ing.note && (
                <span className="text-slate-400"> ({ing.note})</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
