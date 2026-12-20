// A small spinning ring, sized by the text around it (1em).
export default function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`spinner inline-block h-[1em] w-[1em] ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path
        d="M22 12a10 10 0 0 0-10-10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

// In-page "still reading" state: a spinner and a word, instead of bare text
// that looks like the screen has stalled.
export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <p
      role="status"
      className="flex items-center gap-2 py-6 text-sm text-slate-500"
    >
      <Spinner className="text-emerald-600" />
      {label}
    </p>
  );
}
