"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { startAlarm, stopAlarm, unlockAlarm } from "@/lib/alarm";
import { syncAlerts } from "@/lib/timerAlerts";

// Cooking timers started from a recipe's steps.
//
// They live outside any one page: a timer keeps running (and goes off) while
// you check the grocery list. Each one stores the moment it ends rather than a
// countdown, and is saved on this device, so a reload or a paused phone
// never makes it drift.

export type CookingTimer = {
  id: string; // the recipe and the spot in its steps
  label: string; // the wording that was tapped, e.g. "20 minutes"
  title: string; // recipe title
  href: string; // page it was started from
  endAt: number; // ms; meaningless while paused
  pausedLeft: number | null; // ms left when paused
};

const KEY = "cooking-timers";
const FORGET_AFTER = 2 * 60 * 60 * 1000; // a finished timer nobody stopped
const SOUND_FOR = 5 * 60 * 1000; // then it stays on screen, but quiet
// Keep the screen on for a timer ending this soon: a phone that has gone to
// sleep pauses the page, and the alarm with it.
const AWAKE_WITHIN = 3 * 60 * 60 * 1000;

const NONE: CookingTimer[] = [];
let timers: CookingTimer[] = NONE;
let started = false;
let ticker: ReturnType<typeof setInterval> | null = null;
const ringingSince = new Map<string, number>();
const listeners = new Set<() => void>();

export const isRinging = (t: CookingTimer, now = Date.now()) =>
  t.pausedLeft === null && t.endAt <= now;

export const timeLeft = (t: CookingTimer, now = Date.now()) =>
  t.pausedLeft ?? t.endAt - now;

function read(): CookingTimer[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved : NONE;
  } catch {
    return NONE;
  }
}

function change(next: CookingTimer[]) {
  timers = next;
  try {
    if (next.length) window.localStorage.setItem(KEY, JSON.stringify(next));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: timers still run, they just don't survive a reload.
  }
  refresh();
}

// Bring the alarm, the screen lock and the ticker in line with `timers`.
function refresh() {
  const now = Date.now();
  const kept = timers.filter(
    (t) => t.pausedLeft !== null || now - t.endAt < FORGET_AFTER,
  );
  if (kept.length !== timers.length) return change(kept);

  const ringing = timers.filter((t) => isRinging(t, now));
  for (const id of ringingSince.keys())
    if (!ringing.some((t) => t.id === id)) ringingSince.delete(id);
  for (const t of ringing)
    if (!ringingSince.has(t.id)) ringingSince.set(t.id, now);

  if ([...ringingSince.values()].some((since) => now - since < SOUND_FOR))
    startAlarm();
  else stopAlarm();

  const active = timers.some((t) => t.pausedLeft === null);
  if (active && !ticker) ticker = setInterval(refresh, 500);
  if (!active && ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  void keepAwake(
    timers.some((t) => t.pausedLeft === null && t.endAt - now < AWAKE_WITHIN),
  );
  syncAlerts(timers);
  listeners.forEach((l) => l());
}

let wakeLock: WakeLockSentinel | null = null;
let wantAwake = false;
let askingAwake = false;
async function keepAwake(on: boolean) {
  wantAwake = on;
  if (!on) {
    void wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  // The browser drops the lock whenever the page is hidden, so this is asked
  // again on later ticks once it's visible.
  if (askingAwake || document.visibilityState !== "visible") return;
  if ((wakeLock && !wakeLock.released) || !("wakeLock" in navigator)) return;
  askingAwake = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (wantAwake) wakeLock = lock;
    else void lock.release().catch(() => {});
  } catch {
    // Refused (e.g. low battery): the timer still runs while the page is open.
  } finally {
    askingAwake = false;
  }
}

function start() {
  if (started) return;
  started = true;
  timers = read();
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY && e.key !== null) return;
    timers = read();
    refresh();
  });
  document.addEventListener("visibilitychange", refresh);
  // Browsers only allow sound after a tap. Starting a timer is one, but after
  // a reload the first tap anywhere has to do.
  window.addEventListener("click", () => {
    if (timers.length) unlockAlarm();
  });
  refresh();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
  };
}

export function useTimers(): CookingTimer[] {
  return useSyncExternalStore(
    subscribe,
    () => timers,
    () => NONE,
  );
}

// The current time, updated often enough for a seconds display.
export function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [running]);
  return now;
}

const update = (id: string, fn: (t: CookingTimer) => CookingTimer) =>
  change(timers.map((t) => (t.id === id ? fn(t) : t)));

export function startTimer(
  timer: Pick<CookingTimer, "id" | "label" | "title" | "href">,
  seconds: number,
) {
  unlockAlarm();
  change([
    ...timers.filter((t) => t.id !== timer.id),
    { ...timer, endAt: Date.now() + seconds * 1000, pausedLeft: null },
  ]);
}

export const cancelTimer = (id: string) =>
  change(timers.filter((t) => t.id !== id));

export const pauseTimer = (id: string) =>
  update(id, (t) => ({ ...t, pausedLeft: Math.max(0, timeLeft(t)) }));

export const resumeTimer = (id: string) =>
  update(id, (t) => ({ ...t, endAt: Date.now() + timeLeft(t), pausedLeft: null }));

// On a timer that has gone off, the minute counts from now.
export const addMinute = (id: string) =>
  update(id, (t) =>
    t.pausedLeft !== null
      ? { ...t, pausedLeft: t.pausedLeft + 60_000 }
      : { ...t, endAt: Math.max(t.endAt, Date.now()) + 60_000 },
  );

export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
