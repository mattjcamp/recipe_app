"use client";

import {
  addMinute,
  cancelTimer,
  clock,
  isRinging,
  pauseTimer,
  resumeTimer,
  timeLeft,
  useNow,
  type CookingTimer,
} from "@/lib/timers";

// A running timer: the countdown plus pause, +1 min and cancel. Once it goes
// off it turns red and offers Stop.
export default function TimerControls({ timer }: { timer: CookingTimer }) {
  const now = useNow(timer.pausedLeft === null);
  const ringing = isRinging(timer, now);
  const paused = timer.pausedLeft !== null;
  const left = timeLeft(timer, now);
  const button =
    "flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-sm font-semibold";
  const quiet = ringing
    ? "text-red-800 hover:bg-red-100"
    : "text-emerald-800 hover:bg-emerald-100";

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border align-middle font-normal not-italic ${
        ringing
          ? "border-red-400 bg-red-50 text-red-800"
          : paused
            ? "border-slate-300 bg-slate-50 text-slate-600"
            : "border-emerald-500 bg-emerald-50 text-emerald-900"
      }`}
    >
      <span
        role="timer"
        aria-label={`${timer.label} timer`}
        className="pl-3 pr-1 font-semibold tabular-nums"
      >
        {ringing ? (left > -1000 ? "Done" : `Done +${clock(-left)}`) : clock(left)}
      </span>
      {ringing ? (
        <button
          type="button"
          onClick={() => cancelTimer(timer.id)}
          className={`${button} bg-red-600 px-4 text-white hover:bg-red-700`}
        >
          Stop
        </button>
      ) : (
        <button
          type="button"
          onClick={() =>
            paused ? resumeTimer(timer.id) : pauseTimer(timer.id)
          }
          aria-label={paused ? "Resume timer" : "Pause timer"}
          className={`${button} ${quiet}`}
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4 fill-current" aria-hidden>
            {paused ? (
              <path d="M4 2.5v11l9-5.5z" />
            ) : (
              <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" />
            )}
          </svg>
        </button>
      )}
      <button
        type="button"
        onClick={() => addMinute(timer.id)}
        aria-label="Add 1 minute"
        className={`${button} ${quiet}`}
      >
        +1 min
      </button>
      {!ringing && (
        <button
          type="button"
          onClick={() => cancelTimer(timer.id)}
          aria-label="Cancel timer"
          className={`${button} ${quiet}`}
        >
          ✕
        </button>
      )}
    </span>
  );
}
