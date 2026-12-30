"use client";

import { useMemo, type ComponentProps, type ReactNode } from "react";
import SimpleMarkdown from "@/components/SimpleMarkdown";
import TimerControls from "@/components/TimerControls";
import { findTimes } from "@/lib/cookingTimes";
import { startTimer, useTimers } from "@/lib/timers";

// A recipe's instructions with every time tappable: tapping one starts a timer
// that runs right there in the sentence.
export default function TimedSteps({
  recipeId,
  title,
  text,
  crossOff,
}: {
  recipeId: string;
  title: string;
  text: string;
  crossOff?: ComponentProps<typeof SimpleMarkdown>["crossOff"];
}) {
  const timers = useTimers();
  const byId = useMemo(() => new Map(timers.map((t) => [t.id, t])), [timers]);

  function renderText(run: string, spot: string): ReactNode {
    const times = findTimes(run);
    if (times.length === 0) return run;
    const parts: ReactNode[] = [];
    let last = 0;
    for (const { start, end, seconds } of times) {
      const label = run.slice(start, end);
      const id = `${recipeId}|${spot}+${start}`;
      const timer = byId.get(id);
      parts.push(run.slice(last, start));
      parts.push(
        timer ? (
          // Steps can be checkbox rows: a tap that just misses a button here
          // mustn't cross the step off.
          <span key={id} data-timer={id} onClick={(e) => e.preventDefault()}>
            {label} <TimerControls timer={timer} />
          </span>
        ) : (
          <button
            key={id}
            type="button"
            onClick={() =>
              startTimer(
                { id, label, title, href: window.location.pathname },
                seconds,
              )
            }
            aria-label={`Start timer: ${label}`}
            className="inline font-medium text-emerald-700 underline decoration-dotted underline-offset-4 hover:bg-emerald-50"
          >
            {label}
          </button>
        ),
      );
      last = end;
    }
    parts.push(run.slice(last));
    return parts;
  }

  return (
    <SimpleMarkdown text={text} crossOff={crossOff} renderText={renderText} />
  );
}
