"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import TimerControls from "@/components/TimerControls";
import TimerAlertsPrompt from "@/components/TimerAlertsPrompt";
import { loadAlertsKey, useOfferAlerts } from "@/lib/timerAlerts";
import { isRinging, useNow, useTimers } from "@/lib/timers";

// Timers at the bottom of the screen, for when the one in the recipe isn't in
// front of you: those started on another page, and any that has gone off.
export default function TimerDock() {
  const pathname = usePathname();
  const all = useTimers();
  const now = useNow(all.some((t) => t.pausedLeft === null));
  const timers = all.filter((t) => t.href !== pathname || isRinging(t, now));
  const running = all.some((t) => t.pausedLeft === null && !isRinging(t, now));
  const ask = useOfferAlerts() && running;
  useEffect(() => {
    if (running) void loadAlertsKey();
  }, [running]);
  if (timers.length === 0 && !ask) return null;

  return (
    <>
      {/* Room to scroll the end of the page clear of the dock. */}
      <div aria-hidden className="h-24" />
      <div
        className="fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-2xl flex-col gap-2 p-3 sm:bottom-12"
        style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        {ask && <TimerAlertsPrompt />}
        {timers.map((t) => (
          <div
            key={t.id}
            role={isRinging(t, now) ? "alert" : undefined}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-lg"
          >
            <Link href={t.href} className="min-w-0 flex-1 basis-32">
              <span className="block truncate text-sm font-medium">
                {t.title}
              </span>
              <span className="block truncate text-xs text-slate-500">
                {t.label}
              </span>
            </Link>
            <TimerControls timer={t} />
          </div>
        ))}
      </div>
    </>
  );
}
