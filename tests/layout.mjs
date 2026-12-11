// The page layout at the screen shapes players use. The table fills the
// screen's height when there is room beside it for the controls and the
// score, and otherwise its width, with the controls behind a menu button.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const server=await makeServer({root:join(root,'web')});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
const chromium=await launchChromium();

// Where things are on the page: the rink drawn inside the canvas (which keeps
// its shape inside the canvas box), the other parts' boxes, and whether each
// is shown.
const MEASURE=`(()=>{
  const box=element=>{
    if (!element || !element.getClientRects().length) return null;
    const {left,top,right,bottom,width,height}=element.getBoundingClientRect();
    return {left,top,right,bottom,width,height};
  };
  const canvas=document.getElementById('table'), frame=box(canvas);
  const scale=Math.min(frame.width/430,frame.height/780), width=430*scale, height=780*scale;
  const left=frame.left+(frame.width-width)/2, top=frame.top+(frame.height-height)/2;
  return {
    rink:{left,top,right:left+width,bottom:top+height,width,height},
    pixels:[canvas.width,canvas.height],
    brand:box(document.querySelector('.brand')), menu:box(document.getElementById('menu')),
    host:box(document.getElementById('host')), score:box(document.querySelector('.scoreboard')),
    controls:[...document.querySelectorAll('nav button, nav #build')].map(box).filter(Boolean),
    far:box(document.querySelector('.scoreboard .far')), near:box(document.querySelector('.scoreboard .near')),
    status:box(document.querySelector('footer')),
    scroll:[document.scrollingElement.scrollWidth,document.scrollingElement.scrollHeight],
    wordmark:[...document.querySelectorAll('.wordmark > span')].map(box),
    colors:['.wordmark > span:first-child','.wordmark > span:last-child','.wordmark > span:last-child span'].map(selector=>getComputedStyle(document.querySelector(selector)).color),
    brand_text:document.querySelector('.brand').textContent,
    // How many controls share a row: the buttons' distinct left edges, Host
    // and Join aside, as they always share one.
    per_row:new Set([...document.querySelectorAll('nav > button:not(#host):not(#join)')].filter(e=>e.getClientRects().length)
      .map(e=>Math.round(e.getBoundingClientRect().left))).size,
    selectable:['#status','.scoreboard','#table','#lobby-note'].filter(selector=>
      getComputedStyle(document.querySelector(selector)).userSelect!=='none'),
    invite:getComputedStyle(document.getElementById('invite')).userSelect,
  };
})()`;

// Padding around the page when the screen has no safe-area insets.
const PAD={top:10,bottom:10,left:12,right:12};
const within=(part,width,height)=>part.left>=-.5&&part.top>=-.5&&part.right<=width+.5&&part.bottom<=height+.5;
const overlaps=(a,b)=>a.left<b.right-.5&&b.left<a.right-.5&&a.top<b.bottom-.5&&b.top<a.bottom-.5;

const FITS=`(()=>{
  const box=e=>{ if (!e||!e.getClientRects().length) return null; const r=e.getBoundingClientRect(); return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}; };
  const overlaps=${overlaps}, W=innerWidth, H=innerHeight;
  const on=a=>!a||a.left>=-.5&&a.top>=-.5&&a.right<=W+.5&&a.bottom<=H+.5, meet=(a,b)=>a&&b&&overlaps(a,b);
  const frame=box(document.getElementById('table')), scale=Math.min((frame.right-frame.left)/430,(frame.bottom-frame.top)/780);
  const left=(frame.left+frame.right-430*scale)/2, top=(frame.top+frame.bottom-780*scale)/2;
  const rink={left,top,right:left+430*scale,bottom:top+780*scale};
  const score=box(document.querySelector('.scoreboard')), status=box(document.querySelector('footer'));
  const controls=[...document.querySelectorAll('.brand, #menu, nav > *')].map(box).filter(Boolean);
  const problems=[];
  if (meet(score,status)) problems.push('score on the status line');
  if (controls.some(c=>meet(c,status))) problems.push('a control on the status line');
  if (controls.some(c=>meet(c,score))) problems.push('a control on the score');
  if ([score,status,...controls].some(part=>meet(part,rink))) problems.push('something on the table');
  if (![score,status,...controls].every(on)) problems.push('off the screen');
  if (document.scrollingElement.scrollWidth>W||document.scrollingElement.scrollHeight>H) problems.push('the page scrolls');
  return problems.join(', ');
})()`;
async function everySize(page,step,name) {
  const problems=[];
  for (let width=320; width<=1440; width+=step) for (let height=320; height<=1220; height+=step) {
    await page.cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    const found=await page.evaluate(FITS);
    if (found) problems.push(width+'x'+height+': '+found);
  }
  assert.deepEqual(problems,[],name+': every size fits');
}

async function open(screen) {
  const page=await chromium.page('',screen);
  await page.navigate(url);
  await page.wait("document.documentElement?.dataset.ready && !document.getElementById('host').disabled",'startup at '+screen.width+'x'+screen.height);
  await page.evaluate('new Promise(requestAnimationFrame)');
  return page;
}

function common(found,{width,height}) {
  assert.deepEqual(found.scroll,[width,height],'the page does not scroll');
  // A long press that selects text steals the touch steering a paddle.
  assert.deepEqual(found.selectable,[],'game text cannot be selected');
  assert.equal(found.invite,'text','the invite field can be');
  // MECHA over AIRHOCKEY on one line, flush with its end, MECHA blue, AIR
  // white and HOCKEY red, with nothing else under it.
  const [maker,product]=found.wordmark;
  assert.ok(product.height<1.5*maker.height&&Math.abs(product.right-maker.right)<1,'MECHA over AIRHOCKEY, flush right: '+JSON.stringify(found.wordmark));
  assert.deepEqual(found.colors,['rgb(117, 210, 243)','rgb(244, 241, 235)','rgb(252, 118, 102)'],'MECHA blue, AIR white, HOCKEY red');
  assert.equal(found.brand_text,'MECHAAIRHOCKEY','the brand is the wordmark alone');
  for (const name of ['brand','score','status']) {
    assert.ok(found[name]&&within(found[name],width,height),name+' is on screen: '+JSON.stringify(found[name]));
    assert.ok(!overlaps(found[name],found.rink),name+' stays off the table');
  }
  // Drawn at the resolution it is shown at, so it stays sharp.
  assert.ok(found.pixels[0]>=found.rink.width-1,'canvas resolution '+found.pixels+' for '+found.rink.width);
}

// Room on both sides: the table fills the height between the controls and
// the score, with the opponent's score at the far end. Every control fits,
// Install too, as a browser that offers installing shows it, `perRow` to a
// row.
async function sides(screen,perRow) {
  const page=await open(screen);
  await page.evaluate("dispatchEvent(new Event('beforeinstallprompt'))");
  await page.wait("document.getElementById('install').getClientRects().length>0",'the install offer');
  const found=await page.evaluate(MEASURE);
  common(found,screen);
  assert.ok(found.rink.height>=screen.height-PAD.top-PAD.bottom-1,'full height: '+JSON.stringify(found.rink));
  assert.equal(found.menu,null,'no menu button');
  assert.ok(found.host&&found.host.right<=found.rink.left&&found.brand.right<=found.rink.left,'controls left of the table');
  assert.ok(found.controls.length>=8,'every control shows: '+found.controls.length);
  assert.equal(found.per_row,perRow,'controls to a row at '+screen.width+'x'+screen.height);
  for (const control of found.controls) {
    assert.ok(within(control,screen.width,screen.height)&&control.right<=found.rink.left,'control on screen beside the table: '+JSON.stringify(control));
    assert.ok(!overlaps(control,found.status),'control clear of the status line: '+JSON.stringify({control,status:found.status}));
  }
  assert.ok(found.score.left>=found.rink.right,'score right of the table');
  assert.ok(found.far.bottom<=found.near.top,'opponent score above the player score');
}

try {
  // A phone held upright: the table fills the width, with a slim bar above.
  const phone={width:390,height:844};
  const page=await open(phone), found=await page.evaluate(MEASURE);
  common(found,phone);
  assert.ok(found.rink.width>=phone.width-PAD.left-PAD.right-1,'full width: '+JSON.stringify(found.rink));
  assert.equal(found.host,null,'controls wait behind the menu');
  assert.ok(found.menu&&within(found.menu,phone.width,phone.height)&&found.menu.bottom<=found.rink.top,'menu above the table');
  await page.evaluate("document.getElementById('menu').click()");
  await page.wait("document.getElementById('host').getClientRects().length>0",'menu opens');
  const opened=await page.evaluate(MEASURE);
  assert.ok(within(opened.host,phone.width,phone.height),'opened controls on screen');
  assert.equal(await page.evaluate("document.getElementById('swap').getClientRects().length"),0,'an upright phone has no sides to swap');
  assert.deepEqual(await page.evaluate("(a=>[a.href,a.target,a.rel])(document.querySelector('a.wordmark'))"),
    ['https://mecha.llc/','_blank','noopener'],'the wordmark links to its maker');
  await page.evaluate("document.getElementById('practice').click()");
  await page.wait("document.getElementById('host').getClientRects().length===0",'choosing a control closes the menu');

  // A tablet held upright: one column beside the full-height table.
  const tablet={width:900,height:1100};
  const upright=await open(tablet), column=await upright.evaluate(MEASURE);
  common(column,tablet);
  assert.ok(column.rink.height>=tablet.height-PAD.top-PAD.bottom-1,'full height: '+JSON.stringify(column.rink));
  assert.equal(column.menu,null,'no menu button');
  assert.ok(column.host&&column.host.left>=column.rink.right&&column.score.left>=column.rink.right,'controls and score beside the table');
  assert.ok(Math.abs(column.brand.right-column.host.right)<1.5,'the brand flush with the right edge of the controls: '+JSON.stringify([column.brand,column.host]));

  await sides({width:1280,height:800,mobile:false},1);
  // A phone turned sideways: the controls two to a row, taking their
  // column's full height, and the status line under the score.
  await sides({width:844,height:390},2);
  await sides({width:740,height:360},2);
  // A dual-screen phone opened flat: in its own window, and under a
  // browser's address bar, with room for one to a row.
  await sides({width:1114,height:720},1);
  await sides({width:1114,height:640},1);

  // Every size from 320 by 320 CSS pixels, a small phone's width and below a
  // phone turned sideways, up to a large desktop window: nothing overlaps,
  // leaves the screen or scrolls the page. Waiting, sides swapped, and in
  // play, when Pause shows. A page lays itself out again as soon as it is
  // read after a resize, so no size waits for a frame.
  const every=await open({width:390,height:844});
  await every.evaluate("dispatchEvent(new Event('beforeinstallprompt'))");
  await everySize(every,60,'waiting');
  await every.evaluate("document.getElementById('swap').click()");
  await every.wait("document.documentElement.dataset.sides==='swapped'",'sides swapped');
  await everySize(every,120,'sides swapped');
  await every.evaluate("document.getElementById('swap').click()");
  await every.evaluate("document.getElementById('table').dispatchEvent(new PointerEvent('pointerup',{pointerType:'touch',bubbles:true}))");
  await every.wait("document.getElementById('pause').getClientRects().length>0",'in play');
  await everySize(every,120,'in play');

  // The practice opponent's level: chosen in the controls, kept on the device.
  const desk=await open({width:1280,height:800,mobile:false});
  const pressed="[...document.querySelectorAll('.levels button')].filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.textContent)";
  assert.deepEqual(await desk.evaluate(pressed),['Medium'],'medium until chosen otherwise');
  await desk.evaluate("document.getElementById('level-Easy').click()");
  await desk.wait(`${pressed}.join()==='Easy'`,'easy chosen');
  assert.equal(await desk.evaluate("localStorage.getItem('air-hockey-level')"),'easy');
  await desk.navigate(url);
  await desk.wait(`document.documentElement?.dataset.ready && ${pressed}.join()==='Easy'`,'easy kept after a reload');
  // On a wide screen, closing the back returns focus to Look inside itself.
  await desk.evaluate("document.getElementById('look-inside').click()");
  await desk.wait("document.activeElement?.id==='inside-back'",'focus in the back');
  await desk.evaluate("document.getElementById('inside-back').click()");
  await desk.wait("document.documentElement.dataset.inside==='closed' && document.activeElement?.id==='look-inside'",'focus back on Look inside');
  await desk.evaluate("document.getElementById('host').click()");
  await desk.wait("document.querySelector('.levels').hidden",'no level while hosting');

  // Swapping sides, for the other hand: kept on the device.
  const swapping=await open(tablet);
  await swapping.evaluate("document.getElementById('swap').click()");
  await swapping.wait("document.documentElement.dataset.sides==='swapped' && document.getElementById('swap').getAttribute('aria-pressed')==='true'",'sides swapped');
  await swapping.evaluate('new Promise(requestAnimationFrame)');
  const left=await swapping.evaluate(MEASURE);
  common(left,tablet);
  assert.ok(left.host.right<=left.rink.left&&left.score.right<=left.rink.left,'controls and score left of the table: '+JSON.stringify([left.host,left.rink]));
  assert.ok(Math.abs(left.brand.right-left.host.right)<1.5,'the brand still flush with the right edge of the controls');
  assert.equal(await swapping.evaluate("localStorage.getItem('air-hockey-sides')"),'swapped');
  const wide={width:1280,height:800,mobile:false}, mirrored=await open(wide);
  assert.equal(await mirrored.evaluate("document.documentElement.dataset.sides"),'swapped','kept for the next visit');
  const right=await mirrored.evaluate(MEASURE);
  common(right,wide);
  assert.ok(right.score.right<=right.rink.left&&right.rink.left-right.score.right<120,'score left of the table, beside it: '+JSON.stringify([right.score,right.rink]));
  for (const control of right.controls) {
    assert.ok(within(control,wide.width,wide.height)&&control.left>=right.rink.right,'control right of the table: '+JSON.stringify(control));
  }
  await mirrored.evaluate("document.getElementById('swap').click()");
  await mirrored.wait("document.documentElement.dataset.sides==='normal'",'swapped back');
  assert.equal(await mirrored.evaluate("localStorage.getItem('air-hockey-sides')"),'normal');

  // Desktop mode, a mouse and no touch: no Pause button. A click on the
  // table starts practice and takes the mouse; the mouse letting go, as Esc
  // makes it, pauses, and a click on the table plays on.
  const desktop=await open({width:1280,height:800,mobile:false,touch:false});
  await desktop.cdp('Page.bringToFront');
  const at=await desktop.evaluate("(r=>({x:r.left+r.width/2,y:r.top+r.height*.8}))(document.getElementById('table').getBoundingClientRect())");
  const click=async()=>{ for (const type of ['mousePressed','mouseReleased']) await desktop.cdp('Input.dispatchMouseEvent',{type,...at,button:'left',clickCount:1}); };
  await click();
  await desktop.wait("document.pointerLockElement?.id==='table' && document.getElementById('practice').hidden && !document.getElementById('pause').hidden",'a click starts practice and takes the mouse');
  assert.equal(await desktop.evaluate("document.getElementById('pause').getClientRects().length"),0,'no Pause button on a desktop');
  await desktop.evaluate('document.exitPointerLock()');
  await desktop.wait("document.getElementById('status').textContent==='Paused. Tap the table to play on.'",'letting go of the mouse pauses');
  await click();
  await desktop.wait("document.pointerLockElement?.id==='table' && !document.getElementById('status').textContent.startsWith('Paused')",'a click on the table plays on');
  console.log('Chromium layout: the table fills a phone\'s width with controls behind a menu, and the full height beside the controls and score on a tablet, a desktop and a phone turned sideways; the opponent level is chosen there and kept; the brand links to its maker, and the table and controls swap sides for the other hand; nothing overlaps or leaves the screen at any size from 320 by 320 to 1440 by 1220; a desktop has no Pause button, its mouse taken by a click on the table and pausing as it lets go');
} finally {
  await chromium.close();
  await new Promise(resolve=>server.close(resolve));
}
