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
    selectable:['#status','#mode','.scoreboard','#table','#lobby-note'].filter(selector=>
      getComputedStyle(document.querySelector(selector)).userSelect!=='none'),
    invite:getComputedStyle(document.getElementById('invite')).userSelect,
  };
})()`;

// Padding around the page when the screen has no safe-area insets.
const PAD={top:10,bottom:10,left:12,right:12};
const within=(part,width,height)=>part.left>=-.5&&part.top>=-.5&&part.right<=width+.5&&part.bottom<=height+.5;
const overlaps=(a,b)=>a.left<b.right-.5&&b.left<a.right-.5&&a.top<b.bottom-.5&&b.top<a.bottom-.5;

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
  for (const name of ['brand','score','status']) {
    assert.ok(found[name]&&within(found[name],width,height),name+' is on screen: '+JSON.stringify(found[name]));
    assert.ok(!overlaps(found[name],found.rink),name+' stays off the table');
  }
  // Drawn at the resolution it is shown at, so it stays sharp.
  assert.ok(found.pixels[0]>=found.rink.width-1,'canvas resolution '+found.pixels+' for '+found.rink.width);
}

// Room on both sides: the table fills the height between the controls and
// the score, with the opponent's score at the far end.
async function sides(screen) {
  const page=await open(screen), found=await page.evaluate(MEASURE);
  common(found,screen);
  assert.ok(found.rink.height>=screen.height-PAD.top-PAD.bottom-1,'full height: '+JSON.stringify(found.rink));
  assert.equal(found.menu,null,'no menu button');
  assert.ok(found.host&&found.host.right<=found.rink.left&&found.brand.right<=found.rink.left,'controls left of the table');
  assert.ok(found.controls.length>=8,'every control shows: '+found.controls.length);
  for (const control of found.controls) {
    assert.ok(within(control,screen.width,screen.height)&&control.right<=found.rink.left,'control on screen beside the table: '+JSON.stringify(control));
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
  await page.evaluate("document.getElementById('practice').click()");
  await page.wait("document.getElementById('host').getClientRects().length===0",'choosing a control closes the menu');

  // A tablet held upright: one column beside the full-height table.
  const tablet={width:900,height:1100};
  const upright=await open(tablet), column=await upright.evaluate(MEASURE);
  common(column,tablet);
  assert.ok(column.rink.height>=tablet.height-PAD.top-PAD.bottom-1,'full height: '+JSON.stringify(column.rink));
  assert.equal(column.menu,null,'no menu button');
  assert.ok(column.host&&column.host.left>=column.rink.right&&column.score.left>=column.rink.right,'controls and score beside the table');

  await sides({width:1280,height:800,mobile:false});
  await sides({width:844,height:390});

  // The practice opponent's level: chosen in the controls, kept on the device.
  const desk=await open({width:1280,height:800,mobile:false});
  const pressed="[...document.querySelectorAll('.levels button')].filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.textContent)";
  assert.deepEqual(await desk.evaluate(pressed),['Medium'],'medium until chosen otherwise');
  await desk.evaluate("document.getElementById('level-Easy').click()");
  await desk.wait(`${pressed}.join()==='Easy'`,'easy chosen');
  assert.equal(await desk.evaluate("localStorage.getItem('air-hockey-level')"),'easy');
  await desk.navigate(url);
  await desk.wait(`document.documentElement?.dataset.ready && ${pressed}.join()==='Easy'`,'easy kept after a reload');
  await desk.evaluate("document.getElementById('host').click()");
  await desk.wait("document.querySelector('.levels').hidden",'no level while hosting');
  console.log('Chromium layout: the table fills a phone\'s width with controls behind a menu, and the full height beside the controls and score on a tablet, a desktop and a phone turned sideways; the opponent level is chosen there and kept');
} finally {
  await chromium.close();
  await new Promise(resolve=>server.close(resolve));
}
