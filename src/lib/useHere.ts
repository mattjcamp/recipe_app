"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

// The current path plus query string (e.g. "/plan?week=2026-12-14"). The query
// is read after mount so this needs no Suspense boundary.
export function useHere(): string {
  const pathname = usePathname();
  const [search, setSearch] = useState("");
  useEffect(() => {
    setSearch(window.location.search);
  }, [pathname]);
  return pathname + search;
}
