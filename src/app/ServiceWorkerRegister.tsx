"use client";

import { useEffect } from "react";
import { warmRoutes } from "@/lib/offline/warm";

// The tabs that work without a connection. Kept in step with CORE_ROUTES in
// public/sw.js — this is the belt to the worker's braces, re-warming them on
// every load in case the install-time warm ran while the network was flaky.
const OFFLINE_TABS = ["/lists", "/pantry", "/recipes", "/plan"];

// Ask the browser not to evict our offline data (IndexedDB cookbook, lists,
// queued changes, cached pages and photos) under storage pressure or — on
// iOS Safari — after a stretch of not opening the app. Without this, the first
// sign of trouble is opening the app at the store and finding nothing cached.
// Browsers decide on their own heuristics (installed to the home screen helps
// most), so this is a request, not a guarantee; it never prompts on iOS/Chrome.
function requestPersistentStorage() {
  const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
  if (!storage?.persist || !storage.persisted) return;
  storage
    .persisted()
    .then((already) => (already ? true : storage.persist()))
    .catch(() => {
      // unsupported or refused — data stays "best effort", as before
    });
}

// Registers the service worker (production only) for offline support.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    requestPersistentStorage();
    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker
        .register("/sw.js")
        .then(() => warmRoutes(OFFLINE_TABS))
        .catch(() => {
          // registration failures are non-fatal; app still works online
        });
    }
  }, []);
  return null;
}
