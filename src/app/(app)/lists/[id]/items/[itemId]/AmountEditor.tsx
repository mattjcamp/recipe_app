"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatQuantity, parseQuantity } from "@/lib/quantity";
import { updateItem } from "@/lib/offline/store";

// How much to buy: the grocery-list entry's own quantity and unit (never the
// catalog's). Saves through the local-first store, so it works offline.
export default function AmountEditor({
  itemId,
  listId,
  quantity,
  unit,
}: {
  itemId: string;
  listId: string;
  quantity: number | null;
  unit: string | null;
}) {
  const router = useRouter();
  const [qty, setQty] = useState(quantity != null ? formatQuantity(Number(quantity)) : "");
  const [u, setU] = useState(unit ?? "");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = qty.trim();
    const n = text ? parseQuantity(text) : null;
    if (text && n == null) {
      setError("Enter a number, like 2, 1.5 or 1 1/2.");
      return;
    }
    await updateItem(itemId, { quantity: n, unit: u.trim() || null });
    router.push(`/lists/${listId}`);
  }

  return (
    <form onSubmit={onSubmit} className="mb-5 flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-600">Quantity</span>
          <input
            value={qty}
            onChange={(e) => {
              setQty(e.target.value);
              setError(null);
            }}
            inputMode="decimal"
            autoComplete="off"
            placeholder="e.g. 4"
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-slate-600">Unit</span>
          <input
            value={u}
            onChange={(e) => setU(e.target.value)}
            autoComplete="off"
            placeholder="e.g. cans"
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
        Save amount
      </button>
    </form>
  );
}
