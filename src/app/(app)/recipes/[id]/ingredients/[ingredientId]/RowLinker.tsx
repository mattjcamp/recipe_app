"use client";

import Link from "next/link";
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
        <div className="min-w-0 text-sm">
          {item ? (
            <span className="text-lg font-semibold">{item.name}</span>
          ) : (
            <span className="font-medium text-amber-700">
              ⚠ Not linked to a catalog item yet
            </span>
          )}
          {text && (!item || text.trim().toLowerCase() !== item.name.toLowerCase()) && (
            <span className="mt-0.5 block truncate text-xs text-slate-400">
              Recipe originally said “{text}”
            </span>
          )}
        </div>
        {item && (
          <Link
            href={`/family/catalog/${item.id}`}
            className="shrink-0 text-sm font-medium text-emerald-700 hover:underline"
          >
            Edit in catalog
          </Link>
        )}
      </div>
      {open && !item && (
        <div className="mt-3">
          {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
          <ItemPicker
            text={text}
            catalog={catalog}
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
