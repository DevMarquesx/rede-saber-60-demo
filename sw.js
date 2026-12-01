const scope = self.registration.scope;
const chave = "rede-saber-publico-v4:" + scope;
const arquivos = ["./","index.html","app.js","demo.js","dados-demo.json","openapi.json","tema.css",
  "manifest.webmanifest","icone-192.png","icone-512.png","entregas.html","observatorio.html","web/csv.js","escolas.js","municipios_posicoes.json"];
const urls = new Set(arquivos.map(f=>new URL(f,scope).href));
self.addEventListener("install", event => {
  event.waitUntil(caches.open(chave).then(c=>c.addAll([...urls])).then(()=>self.skipWaiting()));
});
self.addEventListener("activate", event => event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith("rede-saber-publico-") && k.endsWith(scope) && k!==chave)
    .map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  if(event.request.method!=="GET") return;
  const url = new URL(event.request.url);
  url.search = "";
  if(!urls.has(url.href)) return;
  event.respondWith(fetch(event.request).catch(async()=>{
    const cache = await caches.open(chave);
    return await cache.match(url.href) || Response.error();
  }));
});
