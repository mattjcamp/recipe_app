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

  if (item) {
    return (
      <Link
        href={`/family/catalog/${item.id}`}
        className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-3 hover:border-emerald-300"
      >
        <span className="min-w-0 truncate text-lg font-semibold">{item.name}</span>
        <span className="text-slate-300">›</span>
      </Link>
    );
  }

  return (
    <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3">
      <p className="text-sm font-medium text-amber-700">
        ⚠ Not linked to a catalog item yet
      </p>
      {text && (
        <p className="mt-0.5 truncate text-xs text-slate-500">Recipe says “{text}”</p>
      )}
      {open && (
        <div className="mt-3">
          {error && <p className="mb-2 text-xs text-red-600">{error}</p>}
          <ItemPicker text={text} catalog={catalog} busy={busy} onPick={pick} />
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
