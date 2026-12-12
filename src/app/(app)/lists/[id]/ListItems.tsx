"use client";

import { QUERY_TIMEOUT_MS, raceDeadline, withDeadline } from "@/lib/offline/deadline";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { GroceryListItem, Ingredient, Location } from "@/lib/database.types";
import { catalogMap, lookOf } from "@/lib/itemDisplay";
import { idbBulkPut, idbPut, idbDelete } from "@/lib/offline/idb";
import {
  getIngredients,
  getListItems,
  reconcileListItems,
  subscribe,
  sync,
  toggleItem as storeToggle,
  moveItems as storeMove,
  deleteItems as storeDelete,
} from "@/lib/offline/store";
import { warmRoutes } from "@/lib/offline/warm";
import { cachePhotoUrls, getCachedPhotoUrls } from "@/lib/offline/recipes";
import { pendingPhotoUrl } from "@/lib/offline/photos";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";

function aisleSortKey(loc: Location | null): number {
  if (!loc) return Number.POSITIVE_INFINITY;
  const n = parseInt(loc.aisle_num ?? "", 10);
  return Number.isNaN(n) ? Number.POSITIVE_INFINITY : n;
}

export default function ListItems({
  listId,
  initialItems,
  locations = {},
  showStoreFilter = true,
  moveTargetListId,
  moveLabel,
  moveOrigin,
  catalog: initialCatalog = [],
  cart = false,
}: {
  catalog?: Ingredient[];
  // Grocery lists: checked items leave the list and collect in a "Cart"
  // section below, from where they go to the pantry or get deleted.
  cart?: boolean;
  listId: string;
  initialItems: GroceryListItem[];
  locations?: Record<string, Location>;
  showStoreFilter?: boolean;
  moveTargetListId?: string;
  moveLabel?: string;
  moveOrigin?: GroceryListItem["origin"];
}) {
  const [items, setItems] = useState<GroceryListItem[]>(initialItems);
  const [store, setStore] = useState(""); // store filter ("" = all)

  // Name, notes and location come from the Item Catalog for linked items.
  const [catalogRows, setCatalogRows] = useState<Ingredient[]>(initialCatalog);
  useEffect(() => {
    if (initialCatalog.length) {
      setCatalogRows(initialCatalog);
      void idbBulkPut("ingredients", initialCatalog);
    } else {
      void getIngredients().then((rows) => rows.length && setCatalogRows(rows));
    }
  }, [initialCatalog]);
  const cat = useMemo(() => catalogMap(catalogRows), [catalogRows]);

  // Thumbnails: the catalog photo for linked items, the item's own photo for
  // ad-hoc ones. Last-known signed URLs come from the local cache (the service
  // worker keeps the image bytes, so they paint offline); missing ones are
  // signed in one batch when online.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const photoPaths = useMemo(
    () =>
      [
        ...new Set(
          items.map((i) => lookOf(i, cat).image_path).filter((p): p is string => !!p),
        ),
      ].sort(),
    [items, cat],
  );
  const photoKey = photoPaths.join("|");
  useEffect(() => {
    if (photoPaths.length === 0) return;
    let active = true;
    (async () => {
      const cached = await getCachedPhotoUrls();
      const known: Record<string, string> = {};
      const missing: string[] = [];
      for (const p of photoPaths) {
        const url = (await pendingPhotoUrl(p)) ?? cached[p];
        if (url) known[p] = url;
        else missing.push(p);
      }
      if (active) setThumbs((t) => ({ ...t, ...known }));
      if (missing.length === 0 || (typeof navigator !== "undefined" && !navigator.onLine))
        return;
      const data = await raceDeadline(
        createClient()
          .storage.from(PHOTO_BUCKET)
          .createSignedUrls(missing, SIGNED_URL_TTL)
          .then((r) => r.data),
        QUERY_TIMEOUT_MS,
        null,
      );
      const fresh: Record<string, string> = {};
      for (const d of data ?? []) if (d.path && d.signedUrl) fresh[d.path] = d.signedUrl;
      if (Object.keys(fresh).length) {
        await cachePhotoUrls(fresh);
        if (active) setThumbs((t) => ({ ...t, ...fresh }));
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoKey]);

  // Item detail routes already asked for this session, so adding or checking
  // things off doesn't re-ask on every keystroke.
  const warmed = useRef(new Set<string>());

  // Cache each item's detail route so tapping an item works offline. The item
  // data is already local; without a cached page payload for the URL the
  // router has nothing to render and falls through to the offline page.
  const warmItems = useCallback(
    (rows: GroceryListItem[]) => {
      if (typeof navigator === "undefined" || !navigator.onLine) return;
      const fresh = rows
        .map((i) => `/lists/${listId}/items/${i.id}`)
        .filter((r) => !warmed.current.has(r));
      if (fresh.length === 0) return;
      for (const r of fresh) warmed.current.add(r);
      warmRoutes(fresh);
    },
    [listId],
  );

  const reload = useCallback(async () => {
    const next = await getListItems(listId);
    setItems(next);
    warmItems(next); // covers items added here or synced from another device
  }, [listId, warmItems]);

  // Local-first load: read IndexedDB immediately (works offline), then if
  // online drain the outbox and reconcile with the server.
  useEffect(() => {
    let active = true;
    (async () => {
      let local = await getListItems(listId);
      if (local.length === 0 && initialItems.length > 0) {
        await idbBulkPut("items", initialItems);
        local = initialItems;
      }
      if (active) setItems(local);

      if (typeof navigator !== "undefined" && navigator.onLine) {
        await sync();
        const supabase = createClient();
        // Deadline: the local list is already on screen, so a stalled
        // refresh should give up quietly rather than hold the effect open.
        const { data } = await withDeadline((signal) =>
          supabase
            .from("grocery_list_items")
            .select("*")
            .eq("list_id", listId)
            .abortSignal(signal),
        );
        if (data) {
          await reconcileListItems(listId, data as GroceryListItem[]);
          local = await getListItems(listId);
          if (active) setItems(local);
        }

        warmRoutes([`/lists/${listId}`]);
        warmItems(local);
      }
    })();

    const unsub = subscribe(() => {
      void reload();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [listId, initialItems, reload, warmItems]);

  // Realtime: mirror other devices' changes into the local cache.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`list-${listId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "grocery_list_items" },
        async (payload) => {
          if (payload.eventType === "DELETE") {
            const old = payload.old as { id: string };
            await idbDelete("items", old.id);
          } else {
            const row = payload.new as GroceryListItem;
            if (row.list_id === listId) await idbPut("items", row);
            else await idbDelete("items", row.id);
          }
          void reload();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [listId, reload]);

  const locOf = (i: GroceryListItem): Location | null => {
    const id = lookOf(i, cat).location_id;
    return id ? locations[id] ?? null : null;
  };

  const stores = useMemo(() => {
    const set = new Set<string>();
    for (const i of items) {
      const s = locOf(i)?.store;
      if (s) set.add(s);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, locations, cat]);

  // In cart mode the main list holds only what's still to get.
  const toGet = useMemo(
    () => (cart ? items.filter((i) => !i.is_checked) : items),
    [items, cart],
  );
  const inCart = useMemo(
    () =>
      cart
        ? items
            .filter((i) => i.is_checked)
            .sort((a, b) => lookOf(a, cat).name.localeCompare(lookOf(b, cat).name))
        : [],
    [items, cart, cat],
  );

  const groups = useMemo(() => {
    const filtered = store
      ? toGet.filter((i) => locOf(i)?.store === store)
      : toGet;
    const byKey = new Map<
      string,
      { loc: Location | null; items: GroceryListItem[] }
    >();
    for (const i of filtered) {
      const loc = locOf(i);
      const key = loc ? loc.id : "__none__";
      if (!byKey.has(key)) byKey.set(key, { loc, items: [] });
      byKey.get(key)!.items.push(i);
    }
    const arr = [...byKey.values()];
    arr.sort((a, b) => {
      const ak = aisleSortKey(a.loc);
      const bk = aisleSortKey(b.loc);
      if (ak !== bk) return ak - bk;
      return (a.loc?.aisle ?? "").localeCompare(b.loc?.aisle ?? "");
    });
    for (const g of arr)
      g.items.sort((a, b) => lookOf(a, cat).name.localeCompare(lookOf(b, cat).name));
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toGet, locations, store, cat]);

  const showHeadings = groups.some((g) => g.loc);
  const anyChecked = items.some((i) => i.is_checked);

  function setChecked(id: string, checked: boolean) {
    // optimistic, then persist locally + queue
    setItems((c) => c.map((i) => (i.id === id ? { ...i, is_checked: checked } : i)));
    void storeToggle(id, checked);
  }
  function moveOut(ids: string[]) {
    if (!moveTargetListId || ids.length === 0) return;
    setItems((c) => c.filter((i) => !ids.includes(i.id)));
    void storeMove(ids, moveTargetListId, moveOrigin);
  }
  function remove(ids: string[], confirmText?: string) {
    if (ids.length === 0) return;
    if (confirmText && !window.confirm(confirmText)) return;
    // optimistic removal; storeDelete persists locally + queues sync
    setItems((c) => c.filter((i) => !ids.includes(i.id)));
    void storeDelete(ids);
  }

  function row(item: GroceryListItem, inCartRow: boolean) {
    const look = lookOf(item, cat);
    const struck = item.is_checked && !cart;
    return (
      <li
        key={item.id}
        className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${
          inCartRow ? "border-emerald-200 bg-emerald-50/50" : "border-slate-200 bg-white"
        }`}
      >
        <input
          type="checkbox"
          checked={item.is_checked}
          onChange={(e) => setChecked(item.id, e.target.checked)}
          aria-label={inCartRow ? "Put back on the list" : "Put in the cart"}
          // Bigger tap target on phones: this is checked one-handed
          // in a grocery aisle, often without looking closely.
          className="h-7 w-7 shrink-0 accent-emerald-600 sm:h-5 sm:w-5"
        />
        <Link
          href={`/lists/${listId}/items/${item.id}`}
          className="flex min-w-0 flex-1 items-center justify-between gap-2"
        >
          {look.image_path && thumbs[look.image_path] && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={thumbs[look.image_path]}
              alt=""
              className={`h-11 w-11 shrink-0 rounded-md object-cover ${
                struck ? "opacity-40" : ""
              }`}
            />
          )}
          <span
            className={`min-w-0 flex-1 ${struck ? "text-slate-400 line-through" : ""}`}
          >
            <span className="block font-medium">
              {look.name}
              {look.notes && !inCartRow && (
                <span className="ml-2 text-sm font-normal text-slate-500">
                  {look.notes}
                </span>
              )}
            </span>
          </span>
          {!inCartRow && <span className="text-slate-300">›</span>}
        </Link>
        {inCartRow && (
          <div className="flex shrink-0 items-center gap-1">
            {moveTargetListId && (
              <button
                onClick={() => moveOut([item.id])}
                className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Move to the pantry"
              >
                → Pantry
              </button>
            )}
            <button
              onClick={() => remove([item.id])}
              className="rounded-md px-2 py-1.5 text-slate-400 hover:text-red-600"
              aria-label="Delete from cart"
              title="Delete from cart"
            >
              ✕
            </button>
          </div>
        )}
      </li>
    );
  }

  if (items.length === 0) {
    return <p className="text-sm text-slate-500">No items yet. Add one above.</p>;
  }

  return (
    <div>
      {showStoreFilter && stores.length > 0 && (
        <div className="mb-4">
          <select
            value={store}
            onChange={(e) => setStore(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}

      {cart && toGet.length === 0 && (
        <p className="text-sm text-slate-500">Everything is in the cart.</p>
      )}

      <div className="flex flex-col gap-4">
        {groups.map((g) => (
          <section key={g.loc?.id ?? "__none__"}>
            {showHeadings && (
              <h2 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {g.loc ? g.loc.aisle || "Aisle" : "No aisle"}
              </h2>
            )}
            <ul className="flex flex-col gap-2">
              {g.items.map((item) => row(item, false))}
            </ul>
          </section>
        ))}
      </div>

      {cart && inCart.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold">
            🛒 Cart
            <span className="text-sm font-normal text-slate-500">
              {inCart.length} item{inCart.length === 1 ? "" : "s"}
            </span>
          </h2>
          <ul className="flex flex-col gap-2">{inCart.map((item) => row(item, true))}</ul>
          <div className="mt-3 flex flex-col gap-2">
            {moveTargetListId && (
              <button
                onClick={() => moveOut(inCart.map((i) => i.id))}
                className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
              >
                Move all to pantry
              </button>
            )}
            <button
              onClick={() =>
                remove(
                  inCart.map((i) => i.id),
                  `Delete ${inCart.length} item${inCart.length === 1 ? "" : "s"} from the cart?`,
                )
              }
              className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
            >
              Delete all from cart
            </button>
          </div>
        </section>
      )}

      {!cart && moveTargetListId && moveLabel && anyChecked && (
        <button
          onClick={() => moveOut(items.filter((i) => i.is_checked).map((i) => i.id))}
          className="mt-6 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          {moveLabel}
        </button>
      )}

      {!cart && anyChecked && (
        <button
          onClick={() => {
            const ids = items.filter((i) => i.is_checked).map((i) => i.id);
            remove(
              ids,
              `Remove ${ids.length} checked item${ids.length === 1 ? "" : "s"} from this list?`,
            );
          }}
          className={`${moveTargetListId && moveLabel ? "mt-2" : "mt-6"} w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50`}
        >
          Remove checked items
        </button>
      )}
    </div>
  );
}
