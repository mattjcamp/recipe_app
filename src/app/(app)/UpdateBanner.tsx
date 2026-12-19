"use client";

import { useEffect, useState } from "react";

// "New version available" strip.
//
// A home-screen app on iPhone is a saved web page that iOS keeps paused in
// memory, so switching back to it shows whatever build was loaded days ago.
// We ask the server which build it's running whenever the app comes back to
// the foreground (and every so often while it stays open) and, if it differs
// from the build this page was loaded from, offer a one-tap refresh. Nothing
// is lost by refreshing: queued offline changes live in IndexedDB.
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "";
const CHECK_EVERY = 30 * 60 * 1000; // while the app stays open and visible
const MIN_GAP = 60 * 1000; // don't re-check on every quick app switch

export default function UpdateBanner() {
  const [available, setAvailable] = useState(false);
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !BUILD) return;
    let lastCheck = 0;
    let stopped = false;

    async function check() {
      if (stopped || document.visibilityState !== "visible") return;
      if (!navigator.onLine || Date.now() - lastCheck < MIN_GAP) return;
      lastCheck = Date.now();
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const { build } = (await res.json()) as { build?: string };
        if (build && build !== BUILD && !stopped) setAvailable(true);
      } catch {
        // offline or a weak signal: try again next time
      }
    }

    check();
    const timer = setInterval(check, CHECK_EVERY);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    // iOS restores a paused home-screen app from its page cache with pageshow.
    window.addEventListener("pageshow", check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
    };
  }, []);

  if (!available) return null;

  async function refresh() {
    setReloading(true);
    // Make sure the new build's service worker is in place first, so the
    // reload is served fresh pages rather than the old build's cache.
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await Promise.race([
        reg?.update(),
        new Promise((r) => setTimeout(r, 3000)),
      ]);
    } catch {
      // no worker or update failed: the reload still fetches from the network
    }
    window.location.reload();
  }

  return (
    <div className="flex items-center justify-center gap-2 bg-emerald-50 px-4 py-2 text-center text-sm text-emerald-800">
      <span>A new version of the app is available.</span>
      <button
        onClick={refresh}
        disabled={reloading}
        className="font-medium text-emerald-700 underline disabled:opacity-50"
      >
        {reloading ? "Refreshing…" : "Tap to refresh"}
      </button>
    </div>
  );
}
