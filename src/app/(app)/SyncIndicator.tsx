"use client";

import { useEffect, useState } from "react";
import { useSyncing } from "@/lib/offline/activity";
import Spinner from "@/components/Spinner";

// How long a sync must run before it's shown, and the least time it stays up
// once shown. Together they stop a quick refresh from flickering the bar.
const SHOW_AFTER_MS = 300;
const MIN_VISIBLE_MS = 800;

// A sliding bar across the top and a "Syncing" pill at the bottom while the
// app is pulling fresh data or pushing queued changes. The cached screen is
// already showing by then, so without this it looks finished when it isn't.
export default function SyncIndicator() {
  const syncing = useSyncing();
  const [visible, setVisible] = useState(false);
  const [shownAt, setShownAt] = useState(0);

  useEffect(() => {
    if (syncing && !visible) {
      const t = setTimeout(() => {
        setVisible(true);
        setShownAt(Date.now());
      }, SHOW_AFTER_MS);
      return () => clearTimeout(t);
    }
    if (!syncing && visible) {
      const left = Math.max(0, MIN_VISIBLE_MS - (Date.now() - shownAt));
      const t = setTimeout(() => setVisible(false), left);
      return () => clearTimeout(t);
    }
  }, [syncing, visible, shownAt]);

  if (!visible) return null;
  return (
    <>
      <div className="sync-bar" aria-hidden="true" />
      <div
        role="status"
        className="pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900/85 px-3.5 py-1.5 text-sm font-medium text-white shadow-lg sm:bottom-16"
      >
        <Spinner />
        Syncing…
      </div>
    </>
  );
}
