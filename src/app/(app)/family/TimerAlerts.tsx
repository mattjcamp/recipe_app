"use client";

import { useEffect, useState } from "react";
import {
  declineAlerts,
  enableAlerts,
  loadAlertsKey,
  sendTestAlert,
  useAlertsState,
} from "@/lib/timerAlerts";

// Timer notifications on this device: on/off and a test.
export default function TimerAlerts() {
  const state = useAlertsState();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void loadAlertsKey().then((key) => setReady(key !== null));
  }, []);

  if (!ready || state === "checking" || state === "unsupported") return null;

  async function run(action: () => Promise<string | null>, done: string | null) {
    setBusy(true);
    setMessage(null);
    setMessage((await action()) ?? done);
    setBusy(false);
  }

  const button =
    "h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60";
  const about = {
    on: "On for this device. You'll be notified when a cooking timer ends, even if it's locked.",
    off: "Get a notification when a cooking timer ends, even if this device is locked.",
    blocked:
      "Notifications are blocked for this app. Allow them in your device's notification settings.",
    "needs-install":
      "To get timer alerts on this iPhone, add the app to your Home Screen (Share, then Add to Home Screen) and open it from there.",
  }[state];

  return (
    <section className="mb-8 rounded-lg border border-slate-200 bg-white px-4 py-3">
      <h2 className="font-medium">⏰ Timer alerts</h2>
      <p className="mt-1 text-sm text-slate-500">{about}</p>
      {state === "off" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => run(enableAlerts, null)}
          className="mt-2 h-10 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          Turn on
        </button>
      )}
      {state === "on" && (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(sendTestAlert, "Lock your phone now. The alert comes in about 10 seconds.")
            }
            className={button}
          >
            Send a test
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setMessage(null);
              declineAlerts();
            }}
            className={button}
          >
            Turn off
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm text-slate-700">
          {message}
        </p>
      )}
    </section>
  );
}
