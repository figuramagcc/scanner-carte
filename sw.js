// Fa aprire l'app subito e anche senza internet. Prima prova la rete (così gli aggiornamenti arrivano),
// se non c'è usa la copia salvata. Le chiamate a Google e ai database delle carte non vengono salvate.
const CACHE = "scanner-carte-v2";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest", "privacy.html", "termini.html",
  "icone/icona-192.png", "icone/icona-512.png", "icone/apple-touch-icon.png", "icone/favicon-32.png",
  "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== "GET") return;
  const mine = url.origin === location.origin || url.hostname === "cdn.jsdelivr.net";
  if(!mine) return;
  e.respondWith(fetch(req).then(res => {
    if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then(r => r || caches.match("index.html"))));
});
