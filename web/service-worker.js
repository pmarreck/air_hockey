/* The packager prepends CACHE and ASSETS, the site's files as paths relative
   to this worker, so the offline copy works wherever the site is served, at
   a domain's root or under a path such as GitHub Pages gives a project. */
const scope=self.registration.scope;
const urls=ASSETS.map(path=>new URL(path,scope).href);
const page=new URL('./',scope).href;
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll(urls);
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
  const url=new URL(event.request.url);
  url.search='';
  url.hash='';
  if (event.request.method!=='GET'||url.origin!==location.origin) return;
  // Opening the game, with or without a pairing code after `#`, opens the page.
  const key=event.request.mode==='navigate'&&url.href===page ? page : urls.includes(url.href) ? url.href : null;
  if (key) event.respondWith((async()=> (await (await caches.open(CACHE)).match(key)) ?? fetch(event.request))());
});
