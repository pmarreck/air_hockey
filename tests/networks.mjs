// Joining across separate network stacks. Each player's Chromium runs in its
// own network namespace and reaches the game server over a virtual network,
// the way two devices would. Browsers name their local addresses with mDNS
// names, so a direct connection depends on each device resolving the other's
// name on a shared network:
// - on one shared network, the guest joins and the match runs in lockstep;
// - on two networks that share only the server, neither device can find the
//   other, and both must say so within the pairing deadline instead of
//   waiting forever.
// Run as root of its own user and network namespace:
//   unshare --user --map-root-user --net node tests/networks.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {launchChromium,until} from './chromium.mjs';

const product=resolve(process.env.AIR_HOCKEY_PRODUCT), root=join(product,'share','air-hockey');
const {makeServer}=await import(pathToFileURL(join(root,'server.mjs')));
const {CONNECT_MS}=await import(pathToFileURL(join(root,'web','pairing.mjs')));

const run=(command,args)=>{
  try { execFileSync(command,args,{stdio:['ignore','ignore','pipe']}); }
  catch (error) { throw new Error(command+' '+args.join(' ')+': '+(error.stderr??error.message)); }
};
const ip=(...args)=>run('ip',args);

// The server's own address. Every network below reaches it through its
// gateway, which is this namespace.
const SERVER='10.77.9.1';
ip('link','set','lo','up');
ip('link','add','game','type','dummy');
ip('addr','add',SERVER+'/32','dev','game');
ip('link','set','game','up');
const server=await makeServer({root:join(root,'web')});
server.listen(0,SERVER);
await once(server,'listening');
const origin='http://'+SERVER+':'+server.address().port;

// A virtual network: a bridge whose own address is its devices' gateway. This
// namespace does not forward between networks, so devices on different
// networks reach the server but not each other.
function network(name,number) {
  ip('link','add',name,'type','bridge');
  ip('addr','add','10.77.'+number+'.1/24','dev',name);
  ip('link','set',name,'up');
  return {name,number,devices:0};
}

const ownNamespace=await readlink('/proc/self/ns/net');
// Every browser started, so a failed run still closes them and removes their profiles.
const browsers=[];
// A Chromium in a new network namespace whose one interface is on `net`.
async function device(net) {
  const number=++net.devices, address='10.77.'+net.number+'.'+(10+number);
  const browser=await launchChromium({stdin:'pipe',
    // Chromium starts on a line from stdin, once its namespace is wired up.
    wrapper:['unshare','--net','--','sh','-c','read go && exec "$0" "$@"'],
    // The origin is plain HTTP; the page needs a secure context for its
    // digests and its offline worker.
    flags:['--unsafely-treat-insecure-origin-as-secure='+origin]});
  browsers.push(browser);
  const pid=String(browser.child.pid);
  await until(()=>readlink('/proc/'+pid+'/ns/net').catch(()=>ownNamespace),found=>found!==ownNamespace,'device namespace',5000);
  const link=net.name+'-'+number;
  ip('link','add',link,'type','veth','peer','name','eth0','netns',pid);
  ip('link','set',link,'master',net.name,'up');
  const inside=(...args)=>run('nsenter',['-t',pid,'-n','ip',...args]);
  inside('link','set','lo','up');
  inside('addr','add',address+'/24','dev','eth0');
  inside('link','set','eth0','up');
  inside('route','add','default','via','10.77.'+net.number+'.1');
  browser.child.stdin.end('go\n');
  return browser;
}

// Records what each page sends: JSON control messages and binary lockstep
// input packets, whose values 3 and 4 are a checksum's tick and value.
const RECORD=`
  const sendWire=RTCDataChannel.prototype.send;
  window.wire=[];
  RTCDataChannel.prototype.send=function(value){
    if (typeof value!=='string') window.wire.push({type:'input',values:Array.from(new Float64Array(value))});
    else window.wire.push(JSON.parse(value));
    return sendWire.call(this,value);
  };`;

const status="document.getElementById('status').textContent";

// A host on `hostNet` invites a guest on `guestNet`, who opens the invite and connects.
async function invite(hostNet,guestNet) {
  const devices=[await device(hostNet),await device(guestNet)];
  const [host,guest]=[await devices[0].page(RECORD),await devices[1].page(RECORD)];
  await host.navigate(origin);
  await host.wait('document.documentElement?.dataset.ready','host startup');
  await host.evaluate("document.getElementById('host').click()");
  const link=await until(()=>host.evaluate("document.getElementById('invite')?.value"),Boolean,'invite');
  assert.equal(new URL(link).origin,origin);
  await guest.navigate(link);
  await guest.wait("document.documentElement?.dataset.ready && document.getElementById('lobby')?.open",'invite landing');
  await guest.evaluate("document.getElementById('connect').click()");
  return {devices,host,guest};
}

async function finish({devices}) {
  for (const browser of devices) {
    assert.deepEqual(browser.errors,[]);
    await browser.close();
  }
}

try {
  // One shared network: the guest joins, the peers connect directly between
  // their host addresses, and both compute the same game.
  const lan=network('lan',1);
  const shared=await invite(lan,lan);
  await Promise.all([shared.host.wait(status+".startsWith('Connected')",'host connection'),
    shared.guest.wait(status+".startsWith('Connected')",'guest connection')]);
  await shared.host.wait("document.getElementById('status').dataset.route==='host/host'",'direct ICE pair');
  const checks=page=>page.evaluate(`Object.fromEntries(window.wire.filter(p=>p.type==='input'&&p.values[3]>0).map(p=>[p.values[3],p.values[4]]))`);
  for (const page of [shared.host,shared.guest]) await page.wait(`window.wire.some(p=>p.type==='input'&&p.values[3]>=120)`,'checksum checkpoints');
  const [hostChecks,guestChecks]=[await checks(shared.host),await checks(shared.guest)];
  const common=Object.keys(hostChecks).filter(tick=>tick in guestChecks);
  assert.ok(common.length>=2,JSON.stringify({hostChecks,guestChecks}));
  for (const tick of common) assert.equal(guestChecks[tick],hostChecks[tick],'checksum at tick '+tick);
  await finish(shared);

  // Two networks that share only the server: neither device can resolve the
  // other's address, and both report it once the deadline passes.
  const one=network('one',2), two=network('two',3);
  const apart=await invite(one,two);
  const joined=Date.now();
  const reason=`${status}.startsWith('Could not find the other device on this network.')`;
  await Promise.all([apart.host.wait(reason,'host reason',CONNECT_MS+20000),
    apart.guest.wait(reason,'guest reason',CONNECT_MS+20000)]);
  assert.ok(Date.now()-joined>=CONNECT_MS-1000,'the reason comes from the deadline');
  for (const page of [apart.host,apart.guest]) {
    assert.match(await page.evaluate("document.getElementById('lobby-note').textContent"),/^Could not find the other device/);
  }
  await finish(apart);
  console.log('Chromium in separate network namespaces: a guest on the same network joins and plays in lockstep; on separate networks both players are told the other device could not be found within '+CONNECT_MS/1000+' s');
} finally {
  // Closing twice is harmless: a browser that already exited just finishes.
  await Promise.all(browsers.map(browser=>browser.close()));
  await new Promise(resolve=>server.close(resolve));
}
