"use client";

import { LoadingState } from "@/components/Spinner";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Link from "next/link";
import { useHere } from "@/lib/useHere";
import { catalogItemHref } from "@/lib/catalogLink";
import type { GroceryListItem, Ingredient, Location } from "@/lib/database.types";
import { idbGet, idbPut } from "@/lib/offline/idb";
import { formatLocation } from "@/lib/location";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";
import { withDeadline } from "@/lib/offline/deadline";
import { cachedFamilyId, cacheFamilyId } from "@/lib/offline/familyId";
import { hasPendingPhoto, pendingPhotoUrl } from "@/lib/offline/photos";
// Generic photo-URL cache — it lives with the cookbook code but isn't specific
// to it: the worker caches image bytes by object path, so replaying the last
// signed URL we saw is enough to paint a photo with no connection.
import { cachePhotoUrls, getCachedPhotoUrl } from "@/lib/offline/recipes";
import {
  getItem,
  getLocations,
  getMemberName,
  cacheMemberName,
  seedReference,
  updateItem,
} from "@/lib/offline/store";
import PhotoCapture from "@/components/PhotoCapture";
import { cacheListKind, cachedListKind, type ListKind } from "@/lib/offline/listKind";
import AmountEditor from "./AmountEditor";
import ItemDetailForm, { type MoveTarget } from "./ItemDetailForm";

// Offline-first item detail: renders from the local cache so it opens instantly
// and works with no connection. When online it refreshes the who-added name and
// signs the photo URL (bytes are then served from the service worker's image
// cache offline).
export default function ItemDetail({
  listId,
  itemId,
}: {
  listId: string;
  itemId: string;
}) {
  // undefined = still loading, null = not found (e.g. offline & not cached).
  const [item, setItem] = useState<GroceryListItem | null | undefined>(
    undefined,
  );
  const [locations, setLocations] = useState<Location[]>([]);
  const [addedByName, setAddedByName] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoReady, setPhotoReady] = useState(false);
  const [familyId, setFamilyId] = useState<string>("");
  const here = useHere();
  // The catalog item this entry points at: the source of its name, photo,
  // notes and location.
  const [catItem, setCatItem] = useState<Ingredient | null>(null);
  // Where "Move" sends this item: grocery list → pantry, pantry → the family's
  // grocery list. Needs a connection to look up; the button hides without one.
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  // Grocery list or pantry: only grocery items get a shopping amount.
  const [listKind, setListKind] = useState<ListKind | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const online = typeof navigator === "undefined" || navigator.onLine;

      // --- local first ----------------------------------------------------
      // Nothing in this block touches the network, so the screen paints right
      // away even when `navigator.onLine` is lying about a one-bar connection.
      // (It used to refresh locations *before* loading the item, which left
      // the screen on "Loading…" for as long as that query took.)
      const cachedLocs = await getLocations();
      if (active && cachedLocs.length) setLocations(cachedLocs);

      // Needed only to build a storage path for a new photo, and remembered by
      // the app layout, so the camera works without waiting on the query below.
      if (active) setFamilyId(cachedFamilyId());
      if (active) setListKind(cachedListKind(listId));

      let local = await getItem(itemId);
      if (active && local) setItem(local);
      let cat: Ingredient | undefined = local?.ingredient_id
        ? await idbGet<Ingredient>("ingredients", local.ingredient_id)
        : undefined;
      if (active && cat) setCatItem(cat);
      // Linked items show the catalog's photo; unknown items their own.
      const photoPathOf = (row: GroceryListItem | undefined) =>
        row?.ingredient_id && cat ? cat.image_path : (row?.image_path ?? null);
      if (local?.added_by) {
        const cached = await getMemberName(local.added_by);
        if (active && cached) setAddedByName(cached);
      }

      // Photo: a shot still waiting to upload wins, then the last signed URL.
      const cachedPath = photoPathOf(local);
      if (cachedPath) {
        const queued = await pendingPhotoUrl(cachedPath);
        const known = queued ?? (await getCachedPhotoUrl(cachedPath));
        if (active && known) setPhotoUrl(known);
      }

      if (!online) {
        if (active) {
          setItem(local ?? null);
          setPhotoReady(true);
        }
        return;
      }

      // --- refreshes ------------------------------------------------------
      // Each one is bounded and independent: a query that times out leaves the
      // cached value on screen instead of holding up the ones after it.
      const supabase = createClient();

      const { data: locData } = await withDeadline((signal) =>
        supabase
          .from("locations")
          .select("*")
          .order("created_at", { ascending: true })
          .abortSignal(signal),
      );
      const freshLocs = (locData as Location[]) ?? [];
      if (freshLocs.length) {
        await seedReference(freshLocs, []);
        if (active) setLocations(freshLocs);
      }

      if (!local) {
        const { data } = await withDeadline((signal) =>
          supabase
            .from("grocery_list_items")
            .select("*")
            .eq("id", itemId)
            .abortSignal(signal)
            .maybeSingle(),
        );
        local = (data as GroceryListItem) ?? undefined;
      }
      if (active) setItem(local ?? null);
      if (!local) {
        if (active) setPhotoReady(true);
        return;
      }

      if (local.ingredient_id) {
        const { data: ingRow } = await withDeadline((signal) =>
          supabase
            .from("ingredients")
            .select("*")
            .eq("id", local!.ingredient_id!)
            .abortSignal(signal)
            .maybeSingle(),
        );
        if (ingRow) {
          cat = ingRow as Ingredient;
          await idbPut("ingredients", cat);
          if (active) setCatItem(cat);
        }
      }

      if (local.added_by) {
        const { data: prof } = await withDeadline((signal) =>
          supabase
            .from("profiles")
            .select("display_name")
            .eq("user_id", local!.added_by!)
            .abortSignal(signal)
            .maybeSingle(),
        );
        const name =
          (prof as { display_name: string | null } | null)?.display_name ?? null;
        if (name) {
          await cacheMemberName(local.added_by, name);
          if (active) setAddedByName(name);
        }
      }

      const { data: listRow } = await withDeadline((signal) =>
        supabase
          .from("grocery_lists")
          .select("family_id, kind")
          .eq("id", listId)
          .abortSignal(signal)
          .maybeSingle(),
      );
      const thisList = listRow as { family_id: string; kind: string } | null;
      if (thisList?.kind === "grocery" || thisList?.kind === "pantry") {
        cacheListKind(listId, thisList.kind);
        if (active) setListKind(thisList.kind);
      }
      const freshFamilyId = thisList?.family_id ?? "";
      if (freshFamilyId) {
        cacheFamilyId(freshFamilyId);
        if (active) setFamilyId(freshFamilyId);

        const { data: lists } = await withDeadline((signal) =>
          supabase
            .from("grocery_lists")
            .select("id, kind, is_favorite, is_archived, created_at")
            .eq("family_id", freshFamilyId)
            .order("created_at", { ascending: true })
            .abortSignal(signal),
        );
        const all =
          (lists as { id: string; kind: string; is_favorite: boolean; is_archived: boolean }[]) ??
          [];
        if (thisList?.kind === "pantry") {
          const grocery = all.filter((l) => l.kind === "grocery" && !l.is_archived);
          const target = grocery.find((l) => l.is_favorite) ?? grocery[0];
          if (target && active)
            setMoveTarget({ listId: target.id, label: "Move to grocery list", origin: "pantry" });
        } else {
          const pantry = all.find((l) => l.kind === "pantry");
          if (pantry && active)
            setMoveTarget({ listId: pantry.id, label: "Move to pantry" });
        }
      }

      // Don't re-sign a photo that hasn't been uploaded yet — there's nothing
      // at that path, and the local preview is the only copy there is.
      const path = photoPathOf(local);
      const stillQueued = await hasPendingPhoto(path);
      if (path && !stillQueued) {
        const { data: signed } = await supabase.storage
          .from(PHOTO_BUCKET)
          .createSignedUrl(path, SIGNED_URL_TTL);
        if (signed?.signedUrl) {
          await cachePhotoUrls({ [path]: signed.signedUrl });
          if (active) setPhotoUrl(signed.signedUrl);
        }
      } else if (!path && active) {
        setPhotoUrl(null);
      }

      if (active) setPhotoReady(true);
    })();
    return () => {
      active = false;
    };
  }, [itemId, listId]);

  if (item === undefined) {
    return <LoadingState />;
  }
  if (item === null) {
    return (
      <p className="text-sm text-slate-500">
        This item isn&apos;t available offline yet. Reconnect to view it.
      </p>
    );
  }

  const linked = !!(item.ingredient_id && catItem);
  const locById = Object.fromEntries(locations.map((l) => [l.id, l]));

  const addedOn = new Date(item.created_at).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <>
      {/* Remount once the signed photo URL resolves so it shows as the initial
          image. Waiting on photoReady avoids a flash of the empty state. */}
      {linked && catItem && (
        <Link
          href={catalogItemHref(catItem.id, here)}
          className="mb-5 block rounded-lg border border-slate-200 bg-white px-4 py-3 hover:border-emerald-300"
        >
          {photoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoUrl}
              alt={catItem.name}
              className="mb-3 max-h-72 w-full rounded-lg bg-slate-50 object-contain"
            />
          )}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-lg font-semibold">{catItem.name}</p>
              {catItem.location_id && locById[catItem.location_id] && (
                <p className="text-sm text-slate-500">
                  {formatLocation(locById[catItem.location_id])}
                </p>
              )}
              {catItem.notes && (
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">
                  {catItem.notes}
                </p>
              )}
            </div>
            <span className="text-slate-300">›</span>
          </div>
        </Link>
      )}

      {!linked && photoReady && (
        <div className="mb-5">
          <PhotoCapture
            key={photoUrl ?? "no-photo"}
            familyId={familyId}
            scope="grocery"
            ownerId={item.id}
            initialUrl={photoUrl}
            queueOffline
            persist={async (path) => {
              await updateItem(item.id, { image_path: path });
            }}
          />
        </div>
      )}

      {listKind === "grocery" && (
        <AmountEditor
          // Remount when a sync brings a different amount from another phone.
          key={`${item.quantity ?? ""}|${item.unit ?? ""}`}
          itemId={item.id}
          listId={listId}
          quantity={item.quantity}
          unit={item.unit}
        />
      )}

      <section className="mb-5 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          History
        </h2>
        <p>
          {addedByName
            ? `Added by ${addedByName} on ${addedOn}.`
            : item.added_by
              ? `Added by a family member on ${addedOn}.`
              : `Added on ${addedOn}.`}
        </p>
        {item.origin === "pantry" && <p>Moved over from the Pantry.</p>}
        {item.origin === "recipe" && (
          <p>Added from a recipe in the meal plan.</p>
        )}
      </section>

      <ItemDetailForm
        linked={linked}
        moveTarget={moveTarget}
        itemId={item.id}
        listId={listId}
        item={item}
      />
    </>
  );
}
