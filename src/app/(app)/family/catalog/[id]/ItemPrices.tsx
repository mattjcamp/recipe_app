"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  PRICE_UNITS,
  compareStores,
  formatMoney,
  formatUnitPrice,
  normalizePriceUnit,
  unitLabel,
  type PriceEntry,
  type Priced,
} from "@/lib/unitPrice";
import { addItemPrice, deleteItemPrice, type PriceFormState } from "../priceActions";

function localToday() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDay(ymd: string) {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function packText(e: Priced) {
  const parts = [formatMoney(Number(e.price))];
  if (e.size != null && e.unit) parts.push(`${Number(e.size)} ${unitLabel(e.unit)}`);
  return parts.join(" for ");
}

// Price log on a catalog item: what it cost at each store, compared by unit
// price ($/oz, $/fl oz, $/sq ft, $/each) so different pack sizes compare fairly.
export default function ItemPrices({
  ingredientId,
  itemName,
  entries,
  knownStores,
  defaultUnit,
}: {
  ingredientId: string;
  itemName: string;
  entries: PriceEntry[];
  knownStores: string[];
  defaultUnit: string | null;
}) {
  const cmp = compareStores(entries);
  const [adding, setAdding] = useState(entries.length === 0);
  const [state, formAction, pending] = useActionState<PriceFormState, FormData>(
    addItemPrice,
    {},
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [today, setToday] = useState("");
  useEffect(() => setToday(localToday()), []);

  // Clear the form after a save, but keep the store and unit for the next one.
  useEffect(() => {
    if (!state.ok || !formRef.current) return;
    const f = formRef.current;
    for (const name of ["price", "size", "notes"]) {
      const el = f.elements.namedItem(name) as HTMLInputElement | null;
      if (el) el.value = "";
    }
    setAdding(false);
  }, [state.ok]);

  const unitDefault =
    normalizePriceUnit(cmp.history[0]?.unit) ?? normalizePriceUnit(defaultUnit) ?? "oz";

  return (
    <section className="mt-8 border-t border-slate-200 pt-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-600">Prices</h2>
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="rounded-lg border border-slate-300 px-2.5 py-1 text-sm font-medium text-emerald-700 hover:bg-slate-50"
          >
            + Add price
          </button>
        )}
      </div>

      {entries.length === 0 && !adding && (
        <p className="text-xs text-slate-500">No prices yet.</p>
      )}

      {cmp.stores.length > 0 && (
        <ul className="mb-3 flex flex-col gap-1.5">
          {cmp.stores.map((s) => (
            <li
              key={s.store}
              className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 ${
                s.best ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"
              }`}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-medium">{s.store}</span>
                  {s.best && (
                    <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                      Best
                    </span>
                  )}
                </span>
                <span className="block text-xs text-slate-500">
                  {packText(s.latest)} · {formatDay(s.latest.seen_on)}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className={`block font-semibold tabular-nums ${
                    s.best ? "text-emerald-700" : "text-slate-800"
                  }`}
                >
                  {formatUnitPrice(s.latest.perBase!, cmp.basis!)}
                </span>
                {!s.best && cmp.stores.length > 1 && s.overBest > 0.005 && (
                  <span className="block text-xs text-slate-500 tabular-nums">
                    +{Math.round(s.overBest * 100)}%
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {cmp.unranked.length > 0 && (
        <ul className="mb-3 flex flex-col gap-1">
          {cmp.unranked.map((e) => (
            <li
              key={e.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{e.store}</span>
                <span className="block text-xs text-slate-500">
                  {packText(e)} · {formatDay(e.seen_on)}
                </span>
              </span>
              <span className="shrink-0 text-xs text-slate-400">
                {e.perBase == null ? "no size" : "different measure"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {cmp.mixedMeasures && (
        <p className="mb-3 text-xs text-amber-700">
          Some prices are by weight and some by volume, so they can&apos;t be compared. If a
          bottle said &quot;oz&quot;, it&apos;s usually fl oz.
        </p>
      )}

      {adding && (
        <form
          ref={formRef}
          action={formAction}
          className="mb-3 flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          <input type="hidden" name="ingredient_id" value={ingredientId} />
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-600">Store</span>
            <input
              name="store"
              required
              list="price-stores"
              autoComplete="off"
              defaultValue={cmp.history[0]?.store ?? ""}
              placeholder="ShopRite"
              className="rounded-lg border border-slate-300 bg-white px-3 py-2"
            />
            <datalist id="price-stores">
              {knownStores.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <div className="flex gap-2">
            <label className="flex w-28 flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Price</span>
              <span className="flex items-center rounded-lg border border-slate-300 bg-white pl-2">
                <span className="text-slate-400">$</span>
                <input
                  name="price"
                  required
                  inputMode="decimal"
                  placeholder="8.99"
                  className="w-full min-w-0 rounded-lg px-1.5 py-2 outline-none"
                />
              </span>
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Size</span>
              <span className="flex gap-1">
                <input
                  name="size"
                  inputMode="decimal"
                  placeholder="16.9"
                  className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
                <select
                  name="unit"
                  defaultValue={unitDefault}
                  aria-label="Unit"
                  className="rounded-lg border border-slate-300 bg-white px-2 py-2"
                >
                  {PRICE_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          </div>
          <div className="flex gap-2">
            <label className="flex w-40 flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Date</span>
              <input
                type="date"
                name="seen_on"
                key={today}
                defaultValue={today}
                className="rounded-lg border border-slate-300 bg-white px-2 py-2"
              />
            </label>
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-slate-600">Note</span>
              <input
                name="notes"
                placeholder="On sale, brand…"
                className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
          </div>
          {state.error && <p className="text-sm text-red-700">{state.error}</p>}
          <div className="flex gap-2">
            <button
              disabled={pending}
              className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {pending ? "Saving…" : `Save price for ${itemName}`}
            </button>
            {entries.length > 0 && (
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {cmp.history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-slate-500">
            All prices ({cmp.history.length})
          </summary>
          <ul className="mt-2 flex flex-col divide-y divide-slate-100">
            {cmp.history.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  <span className="block truncate">
                    <span className="font-medium">{e.store}</span>
                    <span className="text-slate-500"> · {packText(e)}</span>
                  </span>
                  <span className="block truncate text-xs text-slate-400">
                    {formatDay(e.seen_on)}
                    {e.perBase != null && cmp.basis && e.dim === cmp.basis.dim
                      ? ` · ${formatUnitPrice(e.perBase, cmp.basis)}`
                      : ""}
                    {e.notes ? ` · ${e.notes}` : ""}
                  </span>
                </span>
                <form
                  action={deleteItemPrice}
                  onSubmit={(ev) => {
                    if (!confirm(`Delete the ${e.store} price from ${formatDay(e.seen_on)}?`))
                      ev.preventDefault();
                  }}
                >
                  <input type="hidden" name="id" value={e.id} />
                  <input type="hidden" name="ingredient_id" value={ingredientId} />
                  <button
                    className="rounded px-1.5 text-slate-400 hover:text-red-600"
                    aria-label={`Delete ${e.store} price`}
                  >
                    ✕
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
