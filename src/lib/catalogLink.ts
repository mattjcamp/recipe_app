// Links into a catalog item carry the page they came from (?from=/recipes/…),
// so saving the item returns there instead of to the Item Catalog list.

export function catalogItemHref(id: string, from?: string | null): string {
  const back = safeReturnPath(from);
  return back
    ? `/family/catalog/${id}?from=${encodeURIComponent(back)}`
    : `/family/catalog/${id}`;
}

// Only same-site paths: "/x" but not "//host" or "/\host" (open redirects).
export function safeReturnPath(from: unknown): string | null {
  if (typeof from !== "string" || !from.startsWith("/")) return null;
  if (from.startsWith("//") || from.startsWith("/\\")) return null;
  if (from.startsWith("/family/catalog")) return null; // the default anyway
  return from;
}
