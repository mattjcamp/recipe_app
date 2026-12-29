"use client";

import { useEffect, useState } from "react";

// Which lines of a recipe have been crossed off while cooking. Kept on this
// device so a screen lock or a trip to another page mid-recipe doesn't lose
// your place, and forgotten after a while so the next time you cook starts
// fresh.
const TTL_MS = 12 * 60 * 60 * 1000;

function load(storageKey: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const { ids, at } = JSON.parse(raw) as { ids: string[]; at: number };
    if (Date.now() - at > TTL_MS) {
      window.localStorage.removeItem(storageKey);
      return new Set();
    }
    return new Set(ids);
  } catch {
    return new Set();
  }
}

function save(storageKey: string, crossed: Set<string>) {
  try {
    if (crossed.size === 0) window.localStorage.removeItem(storageKey);
    else
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ ids: [...crossed], at: Date.now() }),
      );
  } catch {
    // Storage unavailable (private mode, quota): checks just won't persist.
  }
}

export function useCrossedOff(storageKey: string) {
  const [crossed, setCrossed] = useState<Set<string>>(new Set());
  useEffect(() => {
    setCrossed(load(storageKey));
  }, [storageKey]);

  function toggle(id: string) {
    setCrossed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(storageKey, next);
      return next;
    });
  }
  function clear() {
    const empty = new Set<string>();
    save(storageKey, empty);
    setCrossed(empty);
  }
  return { crossed, toggle, clear };
}
