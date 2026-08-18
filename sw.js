/* Service Worker — H5 离线可用 + 静态资源缓存（API 永不缓存） */
const CACHE = "rescue-bad-photo-v2";
const STATIC = [
  "/",
  "/index.html",
  "/rescue.html",
  "/docs.html",
  "/manifest.webmanifest",
  "/css/style.css",
  "/js/common.js",
  "/js/engine.js",
  "/js/classify.js",
  "/js/prompts.js",
  "/js/rescue.js",
  "/js/vendor/qrcode.js",
  "/js/markdown.js",
  "/js/docs-data.js",
  "/assets/icons/icon-180.png",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/photos/1.jpg",
  "/assets/photos/1_ai_beauty.png",
  "/assets/photos/2.jpg",
  "/assets/photos/2_ai_beauty.png",
  "/assets/photos/3.jpg",
  "/assets/photos/3_ai_beauty.png",
  "/qr.html",
  "/assets/qr-tunnel.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // API 与跨域请求：直连网络
  if (url.pathname.startsWith("/api/") || url.origin !== self.location.origin) return;

  // 静态资源：stale-while-revalidate（先缓存，后台更新）
  if (e.request.method === "GET") {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        const fetchP = fetch(e.request).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }).catch(() => cached);
        return cached || fetchP;
      })
    );
  }
});
