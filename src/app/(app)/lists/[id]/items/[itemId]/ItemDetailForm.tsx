"use client";

import { useRouter } from "next/navigation";
import type { GroceryListItem, Location } from "@/lib/database.types";
import ItemFields, { type ItemFieldDefaults } from "@/components/ItemFields";
import { updateItem, deleteItem, moveItems } from "@/lib/offline/store";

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
  defaults,
  locations,
  linked = false,
  moveTarget = null,
}: {
  moveTarget?: MoveTarget | null;
  linked?: boolean; // name/photo/notes/location live in the Item Catalog
  itemId: string;
  listId: string;
  defaults: ItemFieldDefaults;
  locations: Location[];
}) {
  const router = useRouter();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    await updateItem(itemId, {
      free_text: String(fd.get("name") || "").trim() || null,
      notes: String(fd.get("notes") || "").trim() || null,
      location_id: String(fd.get("location_id") || "") || null,
    });
    router.push(`/lists/${listId}`);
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
      {/* A linked item has nothing of its own to edit here: everything it
          shows comes from the catalog. Unknown items edit their own fields. */}
      {!linked && (
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <ItemFields defaults={defaults} locations={locations} hideAmount />
          <button className="rounded-lg bg-emerald-600 px-3 py-2 font-medium text-white hover:bg-emerald-700">
            Save
          </button>
        </form>
      )}

      <div
        className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${
          linked ? "" : "mt-8 border-t border-slate-200 pt-4"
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
