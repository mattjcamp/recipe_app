import type { NextConfig } from "next";

// A per-build id, handed to the service worker (see ServiceWorkerRegister) so
// every deploy rotates its page caches. Without it, pages and RSC payloads
// cached by an older build keep being served and point at JS chunks the new
// build no longer has: "Application error" or a blank page, most often on
// recipe pages since every recipe route is pre-warmed.
const BUILD_ID =
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? Date.now().toString(36);

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  // Recipe/pantry photos are served from Supabase Storage signed URLs.
  // Add your project's storage hostname here to use next/image with them.
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/**",
      },
    ],
  },
};

export default nextConfig;
