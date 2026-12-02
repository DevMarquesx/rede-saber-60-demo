const chave = "saber60-interface-v11";
const shell = ["/app", "/app.js", "/tema.css", "/encontros.css", "/leitura-encontros.webp", "/icone-192.png", "/web/csv.js", "/escolas.js", "/municipios_posicoes.json"];
self.addEventListener("install", event => event.waitUntil(
  caches.open(chave).then(cache => cache.addAll(shell)).then(() => self.skipWaiting())
));
self.addEventListener("activate", event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith("saber60-interface-") && key !== chave).map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
});
