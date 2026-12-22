const CACHE_NAME = "stellarkraal-v1";
// Separate cache for read-only API data (loans / collateral) so it survives
// static-asset cache bumps and can be served while offline (#1745).
const DATA_CACHE_NAME = "stellarkraal-data-v1";
const STATIC_ASSETS = [
  "/",
  "/manifest.json",
];

// Read-only API endpoints whose last-fetched responses are cached for offline
// viewing. Mutations (POST/PUT/PATCH/DELETE) are never cached.
const OFFLINE_DATA_PATHS = ["/api/loans", "/api/loan/", "/api/collateral"];

function isOfflineDataRequest(url) {
  return OFFLINE_DATA_PATHS.some((p) => url.pathname.startsWith(p));
}

// Marks a cached response as stale so the UI can show a stale indicator.
function markStale(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Offline-Cache", "stale");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Install: pre-cache shell assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// Activate: remove old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== DATA_CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

// Fetch strategy:
//   - API calls (contains /api/): network-first, fail silently (caller shows offline toast)
//   - Static assets (HTML/CSS/JS/fonts): cache-first, fallback to network then cache root
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin
  if (request.method !== "GET") return;
  if (url.origin !== location.origin && !url.pathname.startsWith("/api/")) return;

  // Read-only API data (loans / collateral): network-first, cache the last
  // successful response, and serve it (marked stale) when offline (#1745).
  if (url.pathname.startsWith("/api/") && isOfflineDataRequest(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(DATA_CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return markStale(cached);
            return Response.json(
              { error: "offline", message: "You appear to be offline." },
              { status: 503 }
            );
          })
        )
    );
    return;
  }

  // Other API calls: network-only (let app handle offline toast)
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request).catch(() =>
        Response.json({ error: "offline", message: "You appear to be offline." }, { status: 503 })
      )
    );
    return;
  }

  // Static assets: cache-first
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request).then((response) => {
        // Only cache successful same-origin responses for HTML/CSS/JS/fonts
        if (
          response.ok &&
          url.origin === location.origin &&
          (request.destination === "document" ||
            request.destination === "script" ||
            request.destination === "style" ||
            request.destination === "font" ||
            url.pathname.endsWith(".css") ||
            url.pathname.endsWith(".js") ||
            url.pathname.endsWith(".woff2") ||
            url.pathname.endsWith(".woff") ||
            url.pathname.endsWith(".html"))
        ) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    }).catch(() =>
      // Fallback: serve root shell
      caches.match("/").then((shell) => shell ?? new Response("Offline", { status: 503 }))
    )
  );
});
