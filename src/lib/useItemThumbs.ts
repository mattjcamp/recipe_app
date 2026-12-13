"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { QUERY_TIMEOUT_MS, raceDeadline } from "@/lib/offline/deadline";
import { cachePhotoUrls, getCachedPhotoUrls } from "@/lib/offline/recipes";
import { pendingPhotoUrl } from "@/lib/offline/photos";
import { PHOTO_BUCKET, SIGNED_URL_TTL } from "@/lib/storage";

// Thumbnails for item rows (grocery lists, pantry, recipe ingredients), keyed
// by storage path. Last-known signed URLs come from the local cache (the
// service worker keeps the image bytes, so they paint offline); missing ones
// are signed in one batch when online.
export function useItemThumbs(paths: (string | null | undefined)[]) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const unique = [...new Set(paths.filter((p): p is string => !!p))].sort();
  const key = unique.join("|");

  useEffect(() => {
    if (unique.length === 0) return;
    let active = true;
    (async () => {
      const cached = await getCachedPhotoUrls();
      const known: Record<string, string> = {};
      const missing: string[] = [];
      for (const p of unique) {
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
  }, [key]);

  return thumbs;
}
