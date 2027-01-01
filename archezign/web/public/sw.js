// App shell. Pages and config: network first, past the browser's own 10-minute copy, so always the latest deploy; the kept copy when offline or after 5 slow seconds.
// Built files (hashed names): cache first. Supabase calls (another origin) are never touched;
// work done offline waits in the app's own outbox (IndexedDB) and is sent when the phone is back online.
const CACHE = "az-shell-v1";
self.addEventListener("install", (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE);
  await c.addAll(["./", "./config.js", "./manifest.webmanifest"]).catch(() => {});
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (url.pathname.includes("/assets/") || url.pathname.includes("/icons/")) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })));
    return;
  }
  const key = req.mode === "navigate" ? new URL("./", self.registration.scope).href : req;
  const latest = fetch(url.href, { cache: "no-cache" }).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return res; });
  const kept = () => caches.match(key);
  const slow = new Promise((ok) => setTimeout(() => kept().then((hit) => hit && ok(hit)), 5000));
  e.respondWith(Promise.race([latest.catch(async () => (await kept()) || Response.error()), slow]));
});
