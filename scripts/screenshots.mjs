// Saves screenshots of a built site at the screen shapes players use, for
// reviewing the layout by eye. Usage, from a checkout:
//   CHROMIUM=/path/to/chromium node scripts/screenshots.mjs PRODUCT OUTPUT_DIR
// PRODUCT is a built site (./build --print-out-paths). The browser check's
// script names a suitable Chromium.
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from '../tests/chromium.mjs';

const [product,output]=process.argv.slice(2);
if (!product||!output) throw new Error('usage: node scripts/screenshots.mjs PRODUCT OUTPUT_DIR');
const root=join(resolve(product),'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const SCREENS={
  'phone':{width:390,height:844},
  'phone-menu':{width:390,height:844,menu:true},
  'phone-invite':{width:390,height:844,host:true},
  'phone-sideways':{width:844,height:390},
  'tablet':{width:900,height:1100},
  'desktop':{width:1440,height:900,mobile:false},
};
await mkdir(output,{recursive:true});
const chromium=await launchChromium();
try {
  for (const [name,{menu,host,...screen}] of Object.entries(SCREENS)) {
    const page=await chromium.page('',screen);
    await page.navigate(url);
    await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",name);
    if (menu) await page.evaluate("document.getElementById('menu').click()");
    if (host) {
      await page.evaluate("document.getElementById('host').click()");
      await page.wait("document.getElementById('qr').naturalWidth>0",'invite');
    }
    await page.evaluate('new Promise(resolve=>setTimeout(resolve,300))');
    const image=await page.cdp('Page.captureScreenshot',{format:'png'});
    await writeFile(join(output,name+'.png'),Buffer.from(image.data,'base64'));
    console.log(join(output,name+'.png'));
  }
} finally {
  await chromium.close();
  await new Promise(done=>server.close(done));
}
