import LoadingScreen from "@/components/LoadingScreen";

// Switching tabs: the nav stays put and this fills the page area until the
// new screen arrives, so a slow connection reads as "loading", not "stuck".
export default function Loading() {
  return (
    <div className="flex justify-center py-16">
      <LoadingScreen label="Loading…" slowHint="Still working on it. A weak signal can slow this down." />
    </div>
  );
}
