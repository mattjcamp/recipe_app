"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";

const KEY = "lastSeenTouch";
const EVERY_MS = 60 * 60 * 1000; // record at most once an hour per device

// Records that this person is using the app, for "Last used" on Family →
// Members. Best-effort: skipped offline, and never blocks anything.
export default function TouchLastSeen() {
  useEffect(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    let last = 0;
    try {
      last = Number(localStorage.getItem(KEY) || 0);
    } catch {}
    if (Date.now() - last < EVERY_MS) return;

    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getSession();
      const userId = data.session?.user?.id;
      if (!userId) return;
      const { error } = await supabase
        .from("profiles")
        .update({ last_seen_at: new Date().toISOString() })
        .eq("user_id", userId);
      if (!error) {
        try {
          localStorage.setItem(KEY, String(Date.now()));
        } catch {}
      }
    })();
  }, []);
  return null;
}
