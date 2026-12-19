// The build this server is running, so an open copy of the app can tell when a
// newer version has been deployed (see UpdateBanner). NEXT_PUBLIC_BUILD_ID is
// fixed at build time (next.config.ts), so the page and this route always agree
// within one build and differ across deploys.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(
    { build: process.env.NEXT_PUBLIC_BUILD_ID ?? "" },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
