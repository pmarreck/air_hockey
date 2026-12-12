// Records the link preview card, web/preview.jpg: the picture apps show when
// someone pastes the game's address. A rally is played in a built site, the
// table is taken from its canvas, and the card sets it beside the wordmark.
// Usage, from a checkout:
//   CHROMIUM=/path/to/chromium node scripts/record-preview.mjs PRODUCT web/preview.jpg
// PRODUCT is a built site (./build --print-out-paths). The card is
// 1200 by 630 pixels, the size link previews show. The rally's moment varies
// a little from run to run: look at the card before keeping it.
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from '../tests/chromium.mjs';

const [product,output]=process.argv.slice(2);
if (!product||!output) throw new Error('usage: node scripts/record-preview.mjs PRODUCT OUTPUT.jpg');
const root=join(resolve(product),'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const pause=ms=>new Promise(done=>setTimeout(done,ms));
const chromium=await launchChromium();
try {
  // A tall desktop window, so the table is drawn large.
  const game=await chromium.page('',{width:900,height:1300,mobile:false,touch:false});
  await game.navigate('http://127.0.0.1:'+server.address().port);
  await game.wait('document.documentElement?.dataset.ready','the table');
  await game.cdp('Page.bringToFront');
  // The rink inside the canvas, which keeps its 430 by 780 shape.
  const rink=await game.evaluate(`(()=>{
    const {left,top,width,height}=document.getElementById('table').getBoundingClientRect();
    const scale=Math.min(width/430,height/780);
    return {x:left+(width-430*scale)/2,y:top+(height-780*scale)/2,width:430*scale,height:780*scale,scale:1};
  })()`);
  // A click on the table starts practice, and a quick move up the table
  // strikes the puck toward "HI".
  const at={x:rink.x+rink.width*.42,y:rink.y+rink.height*.9};
  for (const type of ['mousePressed','mouseReleased']) await game.cdp('Input.dispatchMouseEvent',{type,...at,button:'left',clickCount:1});
  await pause(1800);
  for (let step=1; step<=12; step++) {
    await game.cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:at.x+step*4,y:at.y-step*34});
    await pause(16);
  }
  await pause(120);
  // The table alone, on nothing.
  await game.cdp('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
  await game.evaluate("document.documentElement.style.background=document.body.style.background='transparent'");
  const table=(await game.cdp('Page.captureScreenshot',{format:'png',clip:rink})).data;

  const card=await chromium.page('',{width:1200,height:630,mobile:false,touch:false});
  await card.evaluate(`document.open();document.write(${JSON.stringify(CARD(table))});document.close();document.querySelector('img').decode()`);
  const image=await card.cdp('Page.captureScreenshot',{format:'jpeg',quality:86});
  await writeFile(output,Buffer.from(image.data,'base64'));
  console.log(output);
} finally {
  await chromium.close();
  await new Promise(done=>server.close(done));
}

// The card: the wordmark as the game shows it (web/style.css), a line on what
// it is, and the table.
function CARD(table) {
  return `<!doctype html><style>
  body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative;
    background: radial-gradient(ellipse at 72% 45%, #2b3a49 0, #131a22 62%); color: #f4f1eb; font-family: system-ui, sans-serif; }
  .words { position: absolute; left: 76px; top: 0; bottom: 0; display: flex; flex-direction: column; justify-content: center; }
  .wordmark { display: grid; width: max-content; font: italic 900 92px/1 system-ui, sans-serif; letter-spacing: -.065em; }
  .maker { justify-self: end; color: #75d2f3; }
  .product span { color: #fc7666; }
  .rule { width: 64px; height: 4px; background: #fc7666; margin: 34px 0 26px; }
  .line { font: 600 22px/1.4 system-ui, sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #aab8c7; }
  /* The table tilted away, as a player sees it from their end. */
  img { position: absolute; height: 680px; right: 100px; top: -18px; transform: perspective(1500px) rotateX(38deg) rotateZ(-14deg);
    filter: drop-shadow(0 30px 36px #0009); }
</style>
<div class="words">
  <div class="wordmark"><span class="maker">MECHA</span><span class="product">AIR<span>HOCKEY</span></span></div>
  <div class="rule"></div>
  <div class="line">Practice, or play<br>a friend nearby</div>
</div>
<img alt="" src="data:image/png;base64,${table}">`;
}
