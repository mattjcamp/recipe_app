// The app icon with a ring turning around it, and a line saying what's
// happening. Shared by the launch splash (BootSplash) and the route loading
// screens, so a cold start moves from one to the next without a visible seam.
//
// `slowHint` appears only if the wait runs long (CSS-delayed), which is the
// first launch after a new version: everything is downloaded fresh, and that
// is exactly when people give up and swipe the app away.
export default function LoadingScreen({
  label = "Loading your recipes…",
  slowHint = "Still loading. The first open after an update takes a little longer.",
}: {
  label?: string;
  slowHint?: string;
}) {
  return (
    <div role="status" aria-live="polite" className="loading-screen">
      <div className="loading-screen__mark">
        <span className="loading-screen__ring" aria-hidden="true" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" width={72} height={72} />
      </div>
      <p className="loading-screen__label">{label}</p>
      {slowHint && <p className="loading-screen__hint">{slowHint}</p>}
    </div>
  );
}
