// Recipe App service worker.
//
// Goals (especially for using the app away from home):
//   1. Recipe photos load instantly and reliably, even on a flaky connection.
//   2. Pages render immediately from cache, refreshing quietly in the
//      background.
//
// VERSION changes on every deploy, forcing clients onto fresh page/static caches.
// The image cache is intentionally NOT versioned so cached photos survive
// deploys (their contents never change — see the note on signed URLs below).
// The registering page passes the build id as ?v=… (ServiceWorkerRegister), so
// each deploy installs a new worker and drops the previous build's pages.
// The fallback is only used if the worker is registered without it.
const VERSION =
  new URL(self.location.href).searchParams.get("v") || "v10";
const STATIC_CACHE = `static-${VERSION}`;
const PAGE_CACHE = `pages-${VERSION}`;
const IMAGE_CACHE = "images"; // durable across deploys
const OFFLINE_URL = "/offline.html";
const MAX_IMAGES = 400; // rough cap to keep storage bounded

// Network deadlines (ms).
//
// The hard case is not being offline — it's one bar at the back of a store.
// There, `navigator.onLine` is still true and a fetch can stay open for a
// minute before the OS gives up, which is what makes the app feel frozen.
// Every network path the worker owns therefore gets an explicit deadline and
// falls back to the cache (or the offline page) instead of waiting.
const NAV_TIMEOUT = 6000; // someone is watching a blank screen
const REVALIDATE_TIMEOUT = 15000; // background refresh; nobody is waiting
const IMAGE_TIMEOUT = 10000;
const WARM_TIMEOUT = 10000;
const ASSET_TIMEOUT = 10000; // only hit on a cache miss (new build, new font)

// `AbortSignal.timeout` isn't in every Safari we care about, so build it by
// hand. Rejects with an AbortError once `ms` has passed.
function fetchWithTimeout(request, ms, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(request, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

// The tabs that work without a connection. Bumping VERSION rotates PAGE_CACHE,
// which would otherwise leave these routes uncached — and an offline user
// stranded on offline.html with dead links. So they're re-warmed on install.
const CORE_ROUTES = ["/lists", "/pantry", "/recipes", "/plan"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      await staticCache.add(OFFLINE_URL);
      await warmRoutes(CORE_ROUTES); // best effort; never blocks activation
      await self.skipWaiting();
    })(),
  );
});

// The page can ask for extra routes to be cached ahead of time — the recipe
// list does this for every recipe's detail route. Warming lives here rather
// than in the page so the cache names stay private to the worker.
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "warm-routes" && Array.isArray(data.routes)) {
    event.waitUntil(warmRoutes(data.routes));
  }
});

// Cache a route's HTML document *and* its React Server Component payload, so
// both a cold launch and an in-app navigation work offline. The two live under
// different keys ("/x" and "/x?_rsc=warm") so they can't be confused for each
// other. Already-cached routes are skipped, and the first network failure
// stops the run (we've gone offline; there's nothing left to warm).
//
// There is ONE queue for the whole worker. The recipe list asks for every
// recipe each time it opens; before, each ask started its own set of workers,
// so going back and forth stacked up hundreds of page renders that competed
// with the page the user had just tapped.
const warmQueue = [];
const warmQueued = new Set();
let warming = null;

function warmRoutes(routes) {
  for (const route of routes) {
    if (!warmQueued.has(route)) {
      warmQueued.add(route);
      warmQueue.push(route);
    }
  }
  if (!warming) {
    warming = drainWarmQueue().finally(() => {
      warming = null;
    });
  }
  return warming;
}

async function drainWarmQueue() {
  const cache = await caches.open(PAGE_CACHE);
  for (let route = warmQueue.shift(); route; route = warmQueue.shift()) {
    const rscKey = `${route}?_rsc=warm`;
    try {
      if (!(await cache.match(route))) {
        const doc = await fetchWithTimeout(route, WARM_TIMEOUT, {
          credentials: "same-origin",
        });
        if (isCacheableWarm(doc) && isHtml(doc)) await cache.put(route, doc);
      }
      if (!(await cache.match(rscKey, { ignoreVary: true }))) {
        const rsc = await fetchWithTimeout(route, WARM_TIMEOUT, {
          credentials: "same-origin",
          headers: { RSC: "1" },
        });
        if (isCacheableWarm(rsc) && !isHtml(rsc)) await cache.put(rscKey, rsc);
      }
      warmQueued.delete(route);
    } catch {
      // Offline, or the connection is too slow to warm anything useful.
      // Drop the rest; the next ask from a page re-queues it.
      for (const r of warmQueue) warmQueued.delete(r);
      warmQueued.delete(route);
      warmQueue.length = 0;
      return;
    }
  }
}

// `redirected` catches a signed-out user being bounced to /login — caching that
// under /lists would show the login page offline forever.
function isCacheableWarm(res) {
  return res && res.ok && res.type === "basic" && !res.redirected;
}

self.addEventListener("activate", (event) => {
  const keep = new Set([STATIC_CACHE, PAGE_CACHE, IMAGE_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// Supabase Storage objects (private recipe/ingredient photos) are served via
// signed URLs. The signing token in the query string changes on every page
// load, but the object PATH is immutable — each upload writes a brand-new
// random filename. So we cache by the path alone (dropping the query) and serve
// the cached bytes back no matter which token the page requests with. This is
// what stops photos from re-downloading every visit and makes them work offline.
//
// IMPORTANT: only intercept *signed/public* reads (token in the URL). Do NOT
// touch `/object/authenticated/...` requests: those are supabase-js
// `.download()` calls (used by the backup feature) that authenticate with an
// `Authorization` header. handleImage re-fetches from `request.url`, which
// drops that header — so intercepting them would strip the auth and make every
// download fail. Leaving them alone lets the browser send the header normally.
function isStorageImage(url) {
  return (
    url.pathname.includes("/storage/v1/object/") &&
    !url.pathname.includes("/object/authenticated/")
  );
}

// Eviction is least-recently-USED, not oldest-first: keys() returns entries in
// insertion order, and every cache hit re-inserts its entry (see touchImage),
// so the front of the list is whatever hasn't been looked at in the longest
// time. A photo of a weekly recipe therefore stays put however many one-off
// photos are viewed after it.
async function trimImageCache(cache) {
  const keys = await cache.keys();
  const excess = keys.length - MAX_IMAGES;
  for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
}

// Paths already moved to the back of the LRU order since this worker started.
// Browsers stop idle workers often, so this resets regularly — it only exists
// to avoid rewriting the same entry on every render of a list of thumbnails.
const touchedImages = new Set();

// Move a cached image to the most-recently-used end. `put` removes the old
// entry and appends the new one, which is what reorders keys(). Fire and
// forget: a failure just leaves the entry where it was.
function touchImage(cache, keyUrl, cached) {
  if (touchedImages.has(keyUrl)) return;
  touchedImages.add(keyUrl);
  cache.put(keyUrl, cached.clone()).catch(() => touchedImages.delete(keyUrl));
}

async function handleImage(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const keyUrl = request.url.split("?")[0]; // stable key: path without token
  const cached = await cache.match(keyUrl);
  if (cached) {
    touchImage(cache, keyUrl, cached);
    return cached;
  }

  try {
    // CORS fetch so we can read the status and avoid caching error responses
    // (e.g. an expired-token 403). Supabase Storage allows cross-origin GETs.
    const res = await fetchWithTimeout(request.url, IMAGE_TIMEOUT, {
      mode: "cors",
    });
    if (res && res.ok) {
      touchedImages.add(keyUrl); // just inserted at the MRU end
      await cache.put(keyUrl, res.clone());
      await trimImageCache(cache);
    }
    return res;
  } catch {
    // Offline, too slow, or CORS blocked: last-ditch opaque fetch so the <img>
    // still has a chance to render; not cached (can't verify it succeeded).
    return fetchWithTimeout(request, IMAGE_TIMEOUT).catch(() => Response.error());
  }
}

// Pages and RSC payloads: network first, with a short wait before falling back
// to the cache.
//
// These used to be stale-while-revalidate (cache first). That mixed builds:
// after a deploy the cached page was the old build while the next tab's RSC
// payload came fresh from the server, and Next.js answers a build mismatch
// with a full page reload, so every tab switch flashed white. Fetching
// first keeps page and payload on the same build whenever there's a
// connection. On one bar, the cache is used after FRESH_TIMEOUT while the
// request carries on in the background to refresh it for next time.
function isHtml(res) {
  return (res.headers.get("content-type") || "").includes("text/html");
}

const FRESH_TIMEOUT = 2500; // longer than this and the cached copy is shown

// `cachedLookup` finds an exact cached copy; it may stand in for a slow
// network. `offlineLookup` (optional) is a looser last resort used only when
// the network has actually failed.
async function networkFirst(request, cache, cachedLookup, offlineLookup) {
  const lastResort = async () =>
    (await cachedLookup()) || (offlineLookup ? await offlineLookup() : undefined);
  const network = fetchWithTimeout(request, REVALIDATE_TIMEOUT).then((res) => {
    if (res && res.ok && res.type === "basic") cache.put(request, res.clone());
    return res;
  });
  network.catch(() => {}); // a late failure after we've answered is fine

  const deadline = new Promise((resolve) =>
    setTimeout(() => resolve("slow"), FRESH_TIMEOUT),
  );
  try {
    const first = await Promise.race([network, deadline]);
    if (first !== "slow") {
      if (first.ok) return first;
      // Server error: a working cached copy beats an error page.
      return (await cachedLookup()) || first;
    }
  } catch {
    // offline or failed fast: fall through to the cache
    return (await lastResort()) || null;
  }

  // Slow connection: use the cache if there is one, otherwise keep waiting
  // (up to NAV_TIMEOUT in total) for the network.
  const cached = await cachedLookup();
  if (cached) return cached;
  return Promise.race([
    network,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), NAV_TIMEOUT - FRESH_TIMEOUT),
    ),
  ]).catch(async () => (await lastResort()) || null);
}

async function handleNavigate(request) {
  const cache = await caches.open(PAGE_CACHE);
  // Guard against serving an RSC flight payload as a document: the same URL can
  // hold both an HTML entry and (from route warming) a `text/x-component` one.
  const lookup = async () => {
    const hit = await cache.match(request);
    return hit && isHtml(hit) ? hit : undefined;
  };
  const res = await networkFirst(request, cache, lookup);
  return res || (await caches.match(OFFLINE_URL)) || Response.error();
}

// Next.js client-side navigation fetches the target route's React Server
// Component payload instead of a full HTML page. Those requests carry `RSC: 1`.
// We cache the *navigation* payloads (not prefetches, which can be partial),
// network first, so returning to a route already visited works offline and
// never hangs. `ignoreVary` is needed because RSC responses vary on router
// headers we don't want to key on.
function isNavigationRSC(request) {
  return (
    request.headers.get("RSC") === "1" &&
    request.headers.get("Next-Router-Prefetch") !== "1"
  );
}

async function handleRSC(request) {
  const cache = await caches.open(PAGE_CACHE);
  // An exact hit was rendered for this same starting screen, so it's safe to
  // show on a slow connection.
  const exact = async () =>
    (await cache.match(request, { ignoreVary: true })) || undefined;
  // A payload warmed ahead of time (stored as `?_rsc=warm`) is a full-app
  // render, not one made for this navigation: applying it redraws the whole
  // screen. So it's only used when the network has really failed (offline).
  const warmed = async () => {
    const loose = await cache.matchAll(request, {
      ignoreVary: true,
      ignoreSearch: true,
    });
    return loose.find((res) => !isHtml(res));
  };
  return (await networkFirst(request, cache, exact, warmed)) || Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Cross-origin Supabase Storage photos: cache by immutable path.
  if (isStorageImage(url)) {
    event.respondWith(handleImage(request));
    return;
  }

  // Other cross-origin requests (Supabase API / auth): pass through untouched.
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigate(request));
    return;
  }

  // Client-side navigation payloads (RSC): cache like pages so offline nav
  // renders instead of hanging.
  if (isNavigationRSC(request)) {
    event.respondWith(handleRSC(request));
    return;
  }

  // Same-origin static assets (immutable, hashed): cache-first. A miss gets a
  // deadline like every other network path here — on one bar a stalled script
  // or stylesheet would otherwise hold up the whole page.
  const isAsset =
    url.pathname.startsWith("/_next/static") ||
    request.destination === "script" ||
    request.destination === "style" ||
    request.destination === "font" ||
    request.destination === "image";

  if (isAsset) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetchWithTimeout(request, ASSET_TIMEOUT)
            .then((res) => {
              if (res && res.ok) {
                const copy = res.clone();
                caches.open(STATIC_CACHE).then((c) => c.put(request, copy));
              }
              return res;
            })
            .catch(() => Response.error()),
      ),
    );
  }
});

// Notifications for finished cooking timers (supabase/functions/timer-alerts).
// iOS 18.4+ shows these by itself; this is for every other browser.
self.addEventListener("push", (event) => {
  let note = {};
  try {
    note = event.data.json().notification || {};
  } catch {
    // Still show something: a push that shows nothing can cost us permission.
  }
  event.waitUntil(
    self.registration.showNotification(note.title || "Timer done", {
      body: note.body,
      tag: note.tag,
      icon: note.icon,
      renotify: Boolean(note.tag),
      requireInteraction: true,
      vibrate: [400, 200, 400, 200, 400],
      data: { url: note.navigate || "/recipes" },
    }),
  );
});

// Tapping one opens the recipe, in the app's own window if it's still there.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/recipes";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const open = windows.find((w) => w.url === url) || windows[0];
      if (!open) return self.clients.openWindow(url);
      const focused = await open.focus();
      if (focused.url !== url) {
        try {
          await focused.navigate(url);
        } catch {
          return self.clients.openWindow(url); // not controlled by this worker
        }
      }
    })(),
  );
});
