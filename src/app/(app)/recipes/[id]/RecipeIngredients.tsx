"use client";

import { useMemo, useState } from "react";
import type { Ingredient, RecipeIngredient } from "@/lib/database.types";
import { scaleQuantityText } from "@/lib/quantity";
import { itemKey } from "@/lib/itemKey";
import { catalogMap, lookOf } from "@/lib/itemDisplay";
import { useCrossedOff } from "@/lib/useCrossedOff";
import { useItemThumbs } from "@/lib/useItemThumbs";

// The common cases get a button each; anything else goes through Custom.
const FACTORS = [0.5, 1, 2];

function label(f: number) {
  return f === 0.5 ? "½×" : `${f}×`;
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
  recipeId,
  ings,
  catalog = [],
}: {
  recipeId: string;
  ings: RecipeIngredient[];
  catalog?: Ingredient[]; // the Item Catalog: name + photo for linked lines
}) {
  const [preset, setPreset] = useState(1);
  const [custom, setCustom] = useState("");
  const [customOpen, setCustomOpen] = useState(false);

  // Name and photo come from the Item Catalog, as on the grocery list.
  const cat = useMemo(() => catalogMap(catalog), [catalog]);
  const thumbs = useItemThumbs(
    ings.filter((i) => !i.is_heading).map((i) => lookOf(i, cat).image_path),
  );

  const {
    crossed: used,
    toggle: toggleUsed,
    clear: clearUsed,
  } = useCrossedOff(`recipe-used:${recipeId}`);
  const lineIds = ings.filter((i) => !i.is_heading).map((i) => i.id);
  const usedCount = lineIds.filter((id) => used.has(id)).length;

  const customFactor = parsePercent(custom);
  const customActive = custom.trim() !== "";
  const customInvalid = customActive && customFactor === null;
  // An invalid custom entry falls back to the selected preset so the list
  // never shows garbage while the user is mid-typing (e.g. just "-").
  const factor = (customOpen && customFactor) || preset;

  const segment = (active: boolean) =>
    `flex-1 rounded-lg px-3 py-2.5 text-base font-semibold transition-colors ${
      active
        ? "bg-emerald-600 text-white shadow-sm"
        : "text-slate-700 hover:bg-white"
    }`;

  return (
    <div>
      <div className="mb-4">
        <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
          Scale
        </div>
        <div
          role="group"
          aria-label="Scale ingredients"
          className="flex gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
        >
          {FACTORS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={!customOpen && preset === f}
              onClick={() => {
                setPreset(f);
                setCustomOpen(false);
                setCustom("");
              }}
              className={segment(!customOpen && preset === f)}
            >
              {label(f)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={customOpen}
            aria-expanded={customOpen}
            onClick={() => setCustomOpen(true)}
            className={segment(customOpen)}
          >
            {customOpen && customFactor !== null
              ? formatFactor(customFactor)
              : "Custom"}
          </button>
        </div>
        {customOpen && (
          <label className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span>Change by</span>
            <input
              type="number"
              step="any"
              min={-99.9}
              autoFocus
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="±%"
              aria-label="Custom scale percentage"
              aria-invalid={customInvalid}
              className={`w-24 rounded-lg border px-3 py-2 text-base ${
                customInvalid
                  ? "border-red-400 text-red-600"
                  : "border-emerald-600 text-emerald-700"
              }`}
            />
            <span>%</span>
            {customFactor !== null && (
              <span className="text-emerald-700">
                = {formatFactor(customFactor)}
              </span>
            )}
            {customInvalid && (
              <span className="text-red-600">must be above -100</span>
            )}
          </label>
        )}
      </div>

      {usedCount > 0 && (
        <div className="mb-2 flex items-center justify-between px-1 text-sm text-slate-500">
          <span>
            {usedCount} of {lineIds.length} used
          </span>
          <button
            onClick={clearUsed}
            className="rounded-md px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-50"
          >
            Clear checks
          </button>
        </div>
      )}

      <ul className="flex flex-col gap-2 text-slate-700">
        {ings.map((ing) => {
          if (ing.is_heading) {
            return (
              <li
                key={ing.id}
                className="mt-3 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400 first:mt-0"
              >
                {ing.free_text}
              </li>
            );
          }
          const look = lookOf(ing, cat);
          const catalogName = look.linked ? look.name : null;
          const qty = scaleQuantityText(ing.quantity, factor);
          const measure = [qty, ing.unit].filter(Boolean).join(" ");
          // Safety net: a linked line whose amount lives only in its wording
          // still shows that wording, so nothing is hidden.
          const wording =
            catalogName &&
            !measure &&
            !ing.note &&
            itemKey(ing.free_text) !== itemKey(catalogName)
              ? ing.free_text
              : null;
          const details = [measure, ing.note, wording].filter(Boolean).join(" · ");
          const isUsed = used.has(ing.id);
          const thumb = look.image_path ? thumbs[look.image_path] : undefined;
          return (
            <li key={ing.id}>
              <label
                className={`flex cursor-pointer items-center gap-3 rounded-lg border px-4 py-3 ${
                  isUsed ? "border-slate-200 bg-slate-50" : "border-slate-200 bg-white"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isUsed}
                  onChange={() => toggleUsed(ing.id)}
                  aria-label={isUsed ? "Mark as not used yet" : "Mark as used"}
                  // Same big tap target as the grocery list: hands are busy.
                  className="h-7 w-7 shrink-0 accent-emerald-600 sm:h-5 sm:w-5"
                />
                {thumb && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumb}
                    alt=""
                    className={`h-11 w-11 shrink-0 rounded-md object-cover ${
                      isUsed ? "opacity-40" : ""
                    }`}
                  />
                )}
                <span
                  className={`min-w-0 flex-1 ${isUsed ? "text-slate-400 line-through" : ""}`}
                >
                  <span className="block font-medium">
                    {!ing.ingredient_id && !ing.made_here && (
                      <span
                        className="text-amber-500"
                        title="Not linked to a catalog item"
                        aria-label="Not linked to a catalog item"
                      >
                        ⚠{" "}
                      </span>
                    )}
                    {look.name}
                  </span>
                  {details && (
                    <span
                      className={`block text-sm ${isUsed ? "" : "text-slate-500"}`}
                    >
                      {details}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
