/* The packager prepends CACHE and ASSETS from the actual installed files. */
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll(ASSETS);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys()){
      if (key.startsWith('air-hockey-') && key!==CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const path=new URL(event.request.url);
  if (event.request.method!=='GET'||path.origin!==location.origin||path.pathname.startsWith('/api/')) return;
  if (event.request.mode==='navigate'&&path.pathname==='/') {
    event.respondWith((async()=> (await (await caches.open(CACHE)).match('/')) ?? fetch(event.request))());
  } else if (ASSETS.includes(path.pathname)) {
    event.respondWith((async()=> (await (await caches.open(CACHE)).match(path.pathname)) ?? fetch(event.request))());
  }
});
