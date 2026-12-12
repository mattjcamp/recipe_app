"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import ItemPicker, { type PickChoice, type PickerItem } from "@/components/ItemPicker";
import { linkWording } from "@/app/(app)/family/catalog/linkActions";

// Shows (and changes) the catalog item one recipe ingredient points at.
export default function RowLinker({
  rowId,
  text,
  current,
  catalog,
}: {
  rowId: string;
  text: string;
  current: PickerItem | null;
  catalog: PickerItem[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!current);
  const [busy, setBusy] = useState(false);
  const [applyAll, setApplyAll] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [item, setItem] = useState<PickerItem | null>(current);

  async function pick(choice: PickChoice) {
    setBusy(true);
    setError(null);
    const res = await linkWording({ text, rowIds: [rowId], applyAll, ...choice });
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setItem(res.item);
    setOpen(false);
    router.refresh();
  }

  return (
    <div
      className={`mb-5 rounded-lg border px-3 py-3 ${
        item ? "border-slate-200 bg-white" : "border-amber-300 bg-amber-50"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm">
          <span className="text-slate-500">Catalog item: </span>
          {item ? (
            <span className="font-medium">{item.name}</span>
          ) : (
            <span className="font-medium text-amber-700">⚠ not linked</span>
          )}
        </div>
        {item && (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="text-sm font-medium text-emerald-700 hover:underline"
          >
            {open ? "Cancel" : "Change"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3">
          {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
          <ItemPicker
            text={text}
            catalog={catalog}
            currentId={item?.id}
            busy={busy}
            onPick={pick}
          />
          <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={applyAll}
              onChange={(e) => setApplyAll(e.target.checked)}
            />
            Also link “{text}” in other recipes
          </label>
        </div>
      )}
    </div>
  );
}
