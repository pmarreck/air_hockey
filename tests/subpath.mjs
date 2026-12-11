// The site served under a path, as GitHub Pages serves a project site: the
// page, its offline copy and its pairing links must all stay under that path.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const base='/air_hockey/';
const server=await makeServer({root:join(root,'web'),base});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port, site=origin+base;
const chromium=await launchChromium();
try {
  const page=await chromium.page();
  await page.navigate(site);
  await page.wait("document.documentElement?.dataset.ready && Boolean(navigator.serviceWorker.controller)",'startup with an offline copy under '+base);
  assert.equal(await page.evaluate('navigator.serviceWorker.controller.scriptURL'),site+'service-worker.js');
  const manifest=await page.evaluate("fetch(document.querySelector('link[rel=manifest]').href).then(r=>r.json())");
  assert.equal(new URL(manifest.start_url,site+'app.webmanifest').href,site,'installing opens the game under its path');
  await page.evaluate("document.getElementById('host').click()");
  const invite=await page.wait("document.getElementById('invite')?.value",'invite');
  assert.ok((await page.evaluate("document.getElementById('invite').value")).startsWith(site+'#o='),'the invite opens the game under its path');
  // Offline, the installed copy still opens and plays practice.
  await page.cdp('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await page.navigate(site);
  await page.wait("document.documentElement?.dataset.ready && document.getElementById('red-label').textContent==='“HI”'",'offline practice under '+base);
  assert.deepEqual(chromium.errors,[]);
  console.log('Chromium: served under '+base+', the page, its offline copy, the installed app\'s start and the invite links stay under that path');
} finally {
  await chromium.close();
  await new Promise(done=>server.close(done));
}
