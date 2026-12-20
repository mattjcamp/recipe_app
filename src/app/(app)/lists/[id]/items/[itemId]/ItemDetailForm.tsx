"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useHere } from "@/lib/useHere";
import { catalogItemHref } from "@/lib/catalogLink";
import type { GroceryListItem } from "@/lib/database.types";
import { updateItem, deleteItem, moveItems } from "@/lib/offline/store";
import { useOnline } from "@/lib/useOnline";
import { addListItemToCatalog } from "@/app/(app)/family/catalog/linkActions";

export type MoveTarget = {
  listId: string;
  label: string;
  origin?: GroceryListItem["origin"];
};

// Client edit/delete for a grocery/pantry item — routes through the local-first
// store so changes apply instantly and sync when online (queue when offline).
export default function ItemDetailForm({
  itemId,
  listId,
  item,
  linked = false,
  moveTarget = null,
}: {
  moveTarget?: MoveTarget | null;
  linked?: boolean; // name/photo/notes/location live in the Item Catalog
  itemId: string;
  listId: string;
  item: Pick<GroceryListItem, "free_text" | "notes" | "location_id" | "image_path">;
}) {
  const router = useRouter();
  const here = useHere();
  const online = useOnline();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // An item typed onto the list on the fly becomes a real catalog item; its
  // details are then edited on the catalog page we open.
  async function onAddToCatalog() {
    setAdding(true);
    setError(null);
    const res = await addListItemToCatalog({
      itemId,
      name: item.free_text ?? "",
      notes: item.notes,
      location_id: item.location_id,
      image_path: item.image_path,
    });
    if (!res.ok) {
      setAdding(false);
      setError(res.message);
      return;
    }
    await updateItem(itemId, { ingredient_id: res.item.id, free_text: res.item.name });
    router.push(catalogItemHref(res.item.id, here));
  }

  // Catalog items are only taken off this list (or moved); deleting the item
  // itself happens in the Item Catalog. Ad-hoc items are simply deleted.
  async function onDelete() {
    const msg = linked
      ? "Remove this item from the list?"
      : "Delete this item? This can't be undone.";
    if (!confirm(msg)) return;
    await deleteItem(itemId);
    router.push(`/lists/${listId}`);
  }

  async function onMove() {
    if (!moveTarget) return;
    await moveItems([itemId], moveTarget.listId, moveTarget.origin);
    router.push(`/lists/${listId}`);
  }

  return (
    <>
      {!linked && (
        <div className="mb-6">
          <p className="mb-2 text-lg font-semibold">{item.free_text}</p>
          {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
          <button
            onClick={onAddToCatalog}
            disabled={adding || !online}
            className="w-full rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {adding ? "Adding…" : "Add to Item Catalog"}
          </button>
          {!online && (
            <p className="mt-1 text-xs text-slate-400">Needs a connection.</p>
          )}
        </div>
      )}

      <div
        className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${
          linked ? "" : "border-t border-slate-200 pt-4"
        }`}
      >
        {moveTarget && (
          <button
            onClick={onMove}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {moveTarget.label}
          </button>
        )}
        <button
          onClick={onDelete}
          className="text-sm font-medium text-red-600 hover:text-red-700"
        >
          {linked ? "Remove from list" : "Delete item"}
        </button>
      </div>
    </>
  );
}
