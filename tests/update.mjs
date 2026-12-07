// Updating an installed copy from inside the game. The page installs build A
// for offline use; then the site starts serving build B, a copy of A with
// another worker version and revision. Checking for an update must report
// that A is the latest while A is served, report B once it is, and reload
// into B.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chmod,cp,mkdtemp,readdir,readFile,rm,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const siteA=join(root,'web');

// Build B: the same files with a new worker version and build revision. The
// copy keeps the build's read-only modes, so its directory is made writable.
const scratch=await mkdtemp(join(tmpdir(),'air-hockey-update-')), siteB=join(scratch,'web');
async function rewrite(file,change) {
  const before=await readFile(join(siteB,file),'utf8'), after=change(before);
  assert.notEqual(after,before,'build B changes '+file);
  await unlink(join(siteB,file));
  await writeFile(join(siteB,file),after);
}
// Makes `directory` and every directory below it writable.
async function writable(directory) {
  await chmod(directory,0o755);
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    if (entry.isDirectory()) await writable(join(directory,entry.name));
  }
}
const revisionA=(await readFile(join(siteA,'build-info.mjs'),'utf8')).match(/"revision":"([^"]*)"/)[1];
const label="document.getElementById('build').textContent", status="document.getElementById('status').textContent";
let server, chromium;
try {
  await cp(siteA,siteB,{recursive:true});
  await writable(siteB);
  await rewrite('service-worker.js',text=>text.replace(/^const CACHE = "air-hockey-[^"]*";/,'const CACHE = "air-hockey-update-test";'));
  await rewrite('build-info.mjs',text=>text.replace(/"revision":"[^"]*"/,'"revision":"r999-update"'));

  // One port for both builds, as one site that is redeployed.
  server=await makeServer({root:siteA});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port, url='http://127.0.0.1:'+port;
  chromium=await launchChromium();
  const page=await chromium.page('',{width:1280,height:800,mobile:false});
  await page.navigate(url);
  await page.wait("document.documentElement?.dataset.ready && Boolean(navigator.serviceWorker.controller)",'build A installed');
  assert.equal(await page.evaluate(label),'Build '+revisionA);

  await page.evaluate("document.getElementById('update').click()");
  await page.wait(`${status}==='You have the latest build.'`,'no newer build while A is served');

  await new Promise(done=>server.close(done));
  server=await makeServer({root:siteB});
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  await page.evaluate("document.getElementById('update').click()");
  await page.wait(`${status}==='A new build is ready. Reload to play it.' && document.getElementById('update').textContent==='Reload to update'`,'build B ready');
  // The page keeps running A until it reloads.
  assert.equal(await page.evaluate(label),'Build '+revisionA);
  await page.evaluate("document.getElementById('update').click()");
  await page.wait(`document.documentElement?.dataset.ready && ${label}==='Build r999-update'`,'reloaded into build B');
  assert.deepEqual(chromium.errors,[]);
  console.log('Chromium: checking for an update reports the latest build, then installs a newly served build and reloads into it');
} finally {
  await chromium?.close();
  if (server?.listening) await new Promise(done=>server.close(done));
  // Read-only directories from the copy must be writable to be removed.
  await writable(scratch).catch(()=>{});
  await rm(scratch,{recursive:true,force:true});
}
