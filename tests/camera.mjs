// Pairing by camera alone. Chromium's fake camera plays a video file, which
// this test writes to show a QR code: first the host's invite, which the
// guest scans with Join, then the guest's reply, which the host scans. The
// two pages must connect without any code being typed or pasted.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium,until} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey'), website=join(root,'web');
const [{makeServer},{qrModules}]=await Promise.all([import(pathToFileURL(join(root,'server.mjs'))),import(pathToFileURL(join(website,'qr.mjs')))]);

// A one-frame YUV4MPEG2 video of the QR code for `text`, dark modules on
// white, as a camera held up to a screen would see it. Chromium loops it.
function video(text) {
  const width=640, height=480, modules=qrModules(text), size=modules.length+8;
  const scale=Math.floor(Math.min(width,height)/size), left=Math.floor((width-size*scale)/2), top=Math.floor((height-size*scale)/2);
  const luma=Buffer.alloc(width*height,235);
  modules.forEach((row,y)=>row.forEach((dark,x)=>{
    if (!dark) return;
    for (let dy=0; dy<scale; dy++) luma.fill(16,(top+(y+4)*scale+dy)*width+left+(x+4)*scale,(top+(y+4)*scale+dy)*width+left+(x+5)*scale);
  }));
  const chroma=Buffer.alloc(width*height/2,128);
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\nFRAME\n`),luma,chroma]);
}

const scratch=await mkdtemp(join(tmpdir(),'air-hockey-camera-')), camera=join(scratch,'camera.y4m');
await writeFile(camera,video('nothing to scan yet'));
const server=await makeServer({root:website});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const chromium=await launchChromium({flags:['--allow-loopback-in-peer-connection','--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+camera]});
const text=id=>`document.getElementById('${id}').textContent`;
try {
  const host=await chromium.page(), guest=await chromium.page();
  for (const page of [host,guest]) {
    await page.navigate(url);
    await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",'startup');
  }
  await host.evaluate("document.getElementById('host').click()");
  const invite=await until(()=>host.evaluate("document.getElementById('qr').naturalWidth && document.getElementById('invite').value"),Boolean,'host invite');

  // The guest scans the host's invite with Join's camera.
  await writeFile(camera,video(invite));
  await guest.evaluate("document.getElementById('join').click()");
  await guest.wait("document.getElementById('lobby')?.open && !document.getElementById('scan').hidden",'join form');
  await guest.evaluate("document.getElementById('scan').click()");
  const reply=await until(()=>guest.evaluate(`${text('lobby-title')}==='Show your reply' && document.getElementById('invite').value`),Boolean,'guest scanned the invite',30000);
  assert.equal(await guest.evaluate("document.getElementById('scanner').srcObject"),null,'the camera stops once it has read the code');

  // The host scans the guest's reply.
  await writeFile(camera,video(reply));
  await host.evaluate("document.getElementById('scan').click()");
  await Promise.all([host.wait(`${text('status')}.startsWith('Connected')`,'host connected',30000),
    guest.wait(`${text('status')}.startsWith('Connected')`,'guest connected',30000)]);
  assert.equal(await host.evaluate("document.getElementById('scanner').srcObject"),null);
  assert.deepEqual(chromium.errors,[]);
  console.log('Chromium: two players pair by camera alone, each scanning the QR code the other shows');
} finally {
  await chromium.close();
  await new Promise(done=>server.close(done));
  await rm(scratch,{recursive:true,force:true});
}
