"use client";

import { useSyncExternalStore } from "react";

// Is the app talking to the server right now?
//
// Every background refresh (pulling the cookbook, the list, the plan) and
// every push of queued changes goes through `trackSync`, so one hook can say
// "syncing" for all of them. The screen it powers is SyncIndicator: without
// it, a cached list sits there looking finished while fresh data is still on
// its way, and people close the app before it lands.

let active = 0;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Run `work`, counting it as sync activity until it settles. */
export async function trackSync<T>(work: () => Promise<T>): Promise<T> {
  active += 1;
  if (active === 1) emit();
  try {
    return await work();
  } finally {
    active -= 1;
    if (active === 0) emit();
  }
}

export function isSyncing(): boolean {
  return active > 0;
}

/** True while any tracked sync is in flight. */
export function useSyncing(): boolean {
  return useSyncExternalStore(subscribe, isSyncing, () => false);
}
