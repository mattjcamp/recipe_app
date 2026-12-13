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

// A JS chunk that won't load means this page came from an older build (a
// cached page from before a deploy). Reload once to pick up the current build
// instead of leaving an "Application error" or blank screen. The session flag
// stops a reload loop if the chunk is genuinely unreachable (e.g. offline).
const RELOAD_FLAG = "chunk-reload-at";
function isChunkError(reason: unknown): boolean {
  const e = reason as { name?: string; message?: string } | null;
  const text = `${e?.name ?? ""} ${e?.message ?? ""}`;
  return /ChunkLoadError|Loading (CSS )?chunk .* failed|Failed to fetch dynamically imported module/i.test(
    text,
  );
}
function reloadOnceForStaleBuild(reason: unknown) {
  if (!isChunkError(reason) || !navigator.onLine) return;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_FLAG) ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
  } catch {
    return; // storage unavailable: don't risk a loop
  }
  window.location.reload();
}

// Registers the service worker (production only) for offline support.
export default function ServiceWorkerRegister() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => reloadOnceForStaleBuild(e.error ?? e);
    const onRejection = (e: PromiseRejectionEvent) =>
      reloadOnceForStaleBuild(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    requestPersistentStorage();
    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker
        .register(
          `/sw.js?v=${encodeURIComponent(process.env.NEXT_PUBLIC_BUILD_ID ?? "")}`,
        )
        .then(() => warmRoutes(OFFLINE_TABS))
        .catch(() => {
          // registration failures are non-fatal; app still works online
        });
    }
  }, []);
  return null;
}
