"use client";

import { useState } from "react";
import { declineAlerts, enableAlerts } from "@/lib/timerAlerts";

// Offered once, while a timer is running: that's when it makes sense, and the
// phone's own question can only be asked from a tap.
export default function TimerAlertsPrompt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function turnOn() {
    setBusy(true);
    setError(await enableAlerts());
    setBusy(false);
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-lg">
      <p className="text-sm">
        Get a notification when a timer ends, even if this device is locked?
      </p>
      {error && <p className="mt-1 text-sm text-red-700">{error}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={declineAlerts}
          className="h-10 rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-50"
        >
          Not now
        </button>
        <button
          type="button"
          onClick={turnOn}
          disabled={busy}
          className="h-10 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
        >
          Turn on
        </button>
      </div>
    </div>
  );
}
