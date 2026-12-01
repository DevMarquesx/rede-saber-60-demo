const chave = "saber60-interface-v5";
const shell = ["/app", "/app.js", "/tema.css", "/icone-192.png", "/web/csv.js", "/escolas.js", "/municipios_posicoes.json"];
self.addEventListener("install", event => event.waitUntil(caches.open(chave).then(cache => cache.addAll(shell))));
self.addEventListener("activate", event => event.waitUntil(caches.keys().then(keys =>
  Promise.all(keys.filter(key => key.startsWith("saber60-interface-") && key !== chave).map(key => caches.delete(key))))));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
});
