"use client";

import { useSyncExternalStore } from "react";
import { withDeadline } from "@/lib/offline/deadline";
import { createClient } from "@/lib/supabase/client";
import type { CookingTimer } from "@/lib/timers";

// Notifications for cooking timers that end while the phone is locked or
// another app is open, when the page is paused and can't ring.
//
// The server sends them (supabase/timer_alerts.sql), so it has to know about
// every running timer on this device. syncAlerts() compares the timers with
// what the server was last told and sends the difference, which also covers
// timers started with no signal: they're sent once there is one.

export type AlertsState =
  | "checking"
  | "unsupported"
  | "needs-install" // iPhones only allow this from the Home Screen app
  | "off"
  | "on"
  | "blocked";

const CHOICE = "timer-alerts"; // "on", "off", or unset: never asked
const SENT = "timer-alerts-sent";
const RETRY_AFTER = 15_000;
const RPC_TIMEOUT = 10_000;

type Sent = Record<string, { endAt: number; endpoint: string }>;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false; // Alerts can't be kept in step with the timers, so stay off.
  }
}

function getState(): AlertsState {
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    const installed =
      (navigator as { standalone?: boolean }).standalone === true;
    return /iPhone|iPad/.test(navigator.userAgent) && !installed
      ? "needs-install"
      : "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && readStored(CHOICE) === "on"
    ? "on"
    : "off";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Permission can be changed in the phone's settings while we're away.
  document.addEventListener("visibilitychange", listener);
  return () => {
    listeners.delete(listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

export const useAlertsState = (): AlertsState =>
  useSyncExternalStore<AlertsState>(subscribe, getState, () => "checking");

// Whether to offer alerts: they can work here, and nobody has said "Not now".
export const useOfferAlerts = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () =>
      publicKey !== null && getState() === "off" && readStored(CHOICE) === null,
    () => false,
  );

export function declineAlerts() {
  store(CHOICE, "off");
  changed();
  syncAlerts(latest);
}

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await withDeadline(
    (signal) => createClient().rpc(name, args).abortSignal(signal),
    RPC_TIMEOUT,
  );
  if (error) throw error;
  return data as T;
}

// The server's public key, needed once to subscribe this device. Null when
// alerts can't be offered: signed out, offline, or not set up on the server.
let publicKey: string | null = null;
export async function loadAlertsKey(): Promise<string | null> {
  if (publicKey) return publicKey;
  try {
    publicKey = await rpc<string | null>("push_public_key");
    changed();
  } catch {
    // Asked again next time.
  }
  return publicKey;
}

async function pushSubscription(): Promise<PushSubscription> {
  // Not `serviceWorker.ready`: that waits forever where there's no worker.
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error("No service worker");
  const existing = await registration.pushManager.getSubscription();
  if (existing) return existing;
  const key = await loadAlertsKey();
  if (!key) throw new Error("No key");
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
}

// Must be called from a tap: phones only show the permission question then.
// Resolves to a message if it didn't work.
export async function enableAlerts(): Promise<string | null> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      changed();
      return "Notifications weren't allowed, so alerts are still off.";
    }
    await pushSubscription();
    if (!store(CHOICE, "on")) return "This browser won't save the setting.";
    changed();
    retryAt = 0;
    syncAlerts(latest);
    return null;
  } catch {
    return "Couldn't turn on alerts. Check your connection and try again.";
  }
}

// A timer's id holds the wording of its step, which can run long. The server
// and the notification use this instead: the same every time, and short.
async function alertKey(timerId: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(timerId),
  );
  return Array.from(new Uint8Array(hash).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function setAlert(
  subscription: PushSubscription,
  alert: { timer: string; msLeft: number; body: string; href: string },
) {
  const { keys } = subscription.toJSON();
  await rpc("set_timer_alert", {
    p_timer: await alertKey(alert.timer),
    p_ms_left: Math.max(0, Math.round(alert.msLeft)),
    p_endpoint: subscription.endpoint,
    p_p256dh: keys?.p256dh,
    p_auth: keys?.auth,
    p_title: "Timer done",
    p_body: alert.body.slice(0, 500),
    p_url: new URL(alert.href, window.location.origin).href,
  });
}

// An alert in 10 seconds, to try it with the phone locked.
export async function sendTestAlert(): Promise<string | null> {
  try {
    await setAlert(await pushSubscription(), {
      timer: "test",
      msLeft: 8000,
      body: "This is a test. Your timers can reach this phone.",
      href: "/family",
    });
    return null;
  } catch {
    return "Couldn't send a test. Check your connection and try again.";
  }
}

let latest: CookingTimer[] = [];
let busy = false;
let retryAt = 0;

function readSent(): Sent {
  try {
    return JSON.parse(readStored(SENT) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function saveSent(id: string, value: Sent[string] | null) {
  const sent = readSent(); // again: another tab may have written
  if (value) sent[id] = value;
  else delete sent[id];
  // Without a record of it, the loop below would send the same thing forever.
  if (!store(SENT, JSON.stringify(sent))) throw new Error("Storage full");
}

// The next thing the server needs to hear, if any.
function nextStep(sent: Sent) {
  const now = Date.now();
  const on = getState() === "on";
  const wanted = new Map(
    latest
      .filter(
        (t) =>
          on &&
          t.pausedLeft === null &&
          // Ended with the app on screen: it's ringing right here.
          (t.endAt > now || document.visibilityState === "hidden"),
      )
      .map((t) => [t.id, t]),
  );
  for (const id of Object.keys(sent))
    if (!wanted.has(id)) return { cancel: id, endpoint: sent[id].endpoint };
  for (const t of wanted.values())
    if (t.endAt > now && sent[t.id]?.endAt !== t.endAt) return { set: t };
  return null;
}

// Cheap when nothing has changed: timers.ts calls it on every tick.
export function syncAlerts(timers: CookingTimer[]) {
  latest = timers;
  if (busy || Date.now() < retryAt || !nextStep(readSent())) return;
  busy = true;
  void (async () => {
    try {
      for (let step = nextStep(readSent()); step; step = nextStep(readSent())) {
        if (step.set) {
          const { id, endAt, label, title, href } = step.set;
          const subscription = await pushSubscription();
          await setAlert(subscription, {
            timer: id,
            msLeft: endAt - Date.now(),
            body: `${label} · ${title}`,
            href,
          });
          saveSent(id, { endAt, endpoint: subscription.endpoint });
        } else {
          const key = await alertKey(step.cancel);
          await rpc("cancel_timer_alert", {
            p_timer: key,
            p_endpoint: step.endpoint,
          });
          saveSent(step.cancel, null);
          await closeNotification(key);
        }
      }
    } catch {
      retryAt = Date.now() + RETRY_AFTER;
      setTimeout(() => syncAlerts(latest), RETRY_AFTER + 100);
    } finally {
      busy = false;
    }
  })();
}

// Back in the app: its notification has done its job.
async function closeNotification(tag: string) {
  const registration = await navigator.serviceWorker.getRegistration();
  const shown = (await registration?.getNotifications({ tag })) ?? [];
  shown.forEach((n) => n.close());
}

if (typeof window !== "undefined")
  window.addEventListener("online", () => {
    retryAt = 0;
    syncAlerts(latest);
  });
