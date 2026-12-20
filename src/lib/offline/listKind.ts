// Whether a list is a grocery list or the pantry, remembered locally.
//
// The item screen shows the shopping amount only for grocery-list items, and
// it has to know that with no connection (in a store with one bar). The list
// screen knows its kind from the server render and writes it here before any
// item on it can be tapped.

const KEY = "recipe-app:list-kind:";

export type ListKind = "grocery" | "pantry";

export function cacheListKind(listId: string, kind: ListKind): void {
  if (!listId) return;
  try {
    window.localStorage.setItem(KEY + listId, kind);
  } catch {
    // private mode or blocked storage — the item screen asks the server
  }
}

export function cachedListKind(listId: string): ListKind | null {
  try {
    const v = window.localStorage.getItem(KEY + listId);
    return v === "grocery" || v === "pantry" ? v : null;
  } catch {
    return null;
  }
}
