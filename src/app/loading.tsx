import LoadingScreen from "@/components/LoadingScreen";

// Shown while a signed-in screen is being prepared on the server (checking the
// family, loading lists). Being at the root, it wraps the app layout too, so a
// cold launch streams this straight away instead of a blank page.
export default function Loading() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <LoadingScreen />
    </div>
  );
}
