"use client";

import { useEffect, useRef, useState } from "react";
import LoadingScreen from "@/components/LoadingScreen";

// Launch splash. It is part of the server-rendered HTML, so it is on screen as
// soon as the first bytes arrive, before any JavaScript has downloaded, and it
// covers the page until React has hydrated it (the point where taps start to
// work). After a new build that gap is long: every script is a fresh download,
// and a screen that looks finished but ignores taps, or a blank one, is what
// makes people close the app.
//
// The overlay fades in only after a short delay (see .boot-splash in
// globals.css), so on an ordinary launch, where hydration is quick, it never
// shows at all. If scripts never arrive it steps aside on its own after a
// while, so the server-rendered page is still readable.
export default function BootSplash() {
  const ref = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opacity = Number(getComputedStyle(el).opacity);
    if (opacity < 0.05) {
      setGone(true); // hydrated before it showed: nothing to fade
      return;
    }
    // Freeze the CSS animation where it is, then fade from there.
    el.style.animation = "none";
    el.style.opacity = String(opacity);
    void el.offsetWidth;
    el.style.transition = "opacity 250ms ease";
    el.style.opacity = "0";
    el.style.pointerEvents = "none";
    const t = setTimeout(() => setGone(true), 260);
    return () => clearTimeout(t);
  }, []);

  if (gone) return null;
  return (
    <div ref={ref} className="boot-splash">
      <LoadingScreen />
    </div>
  );
}
