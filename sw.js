self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  const scope = self.registration.scope;
  const chaves = (await caches.keys()).filter(chave => chave.startsWith("rede-saber-publico-") && chave.endsWith(scope));
  await Promise.all(chaves.map(chave => caches.delete(chave)));
  await self.clients.claim();
  await self.registration.unregister();
})()));
