import {createHash} from 'node:crypto';
import {chmod,cp,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {crc32,deflateSync} from 'node:zlib';

const [out,packagePath,commit,count,corePath,uiPath,qrPath]=process.argv.slice(2);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
await cp('web',out,{recursive:true});
const library=join(packagePath,'share','core-math');
const wasm=await readFile(join(packagePath,'lib','core-math.wasm'));
await writeFile(join(out,'core-math.wasm'),wasm);
const coreWasm=await readFile(join(corePath,'core.wasm'));
await writeFile(join(out,'core.wasm'),coreWasm);
await mkdir(join(out,'core-math'));
for (const name of (await readdir(library)).filter(name=>/^batch(?:-.+)?\.mjs$/.test(name))) {
  await cp(join(library,name),join(out,'core-math',name));
}
await cp(join(library,'licenses'),join(out,'licenses'),{recursive:true});
// The Joy interface: its wasm, Joy's runtime and their licenses.
const uiWasm=await readFile(join(uiPath,'ui.wasm'));
await writeFile(join(out,'ui.wasm'),uiWasm);
await cp(join(uiPath,'joy-runtime.js'),join(out,'joy-runtime.js'));
// Copies from the Nix store keep its read-only modes.
await chmod(join(out,'licenses'),0o755);
await cp(join(uiPath,'licenses'),join(out,'licenses'),{recursive:true});
// The QR code libraries for pairing, unmodified, and their licenses.
await chmod(join(out,'licenses'),0o755);
await cp(join(qrPath,'licenses'),join(out,'licenses'),{recursive:true});
await cp(join(qrPath,'vendor'),join(out,'vendor'),{recursive:true});
const provenance=JSON.parse(await readFile(join(library,'provenance.json'),'utf8'));
const provider='core-math-wasm/sha256:'+sha(wasm);
const compatibility=sha(JSON.stringify([provider,sha(coreWasm),...await Promise.all(
  ['core.mjs','core-wasm.mjs','lockstep.mjs','physics.mjs','protocol.mjs'].map(file=>readFile(join(out,file)).then(sha)))]));
// A build of uncommitted changes has no commit to name it by.
const revision=count&&/^[a-f0-9]{40}$/.test(commit)?'r'+count+'-'+commit.slice(0,6):'development';
await writeFile(join(out,'build-info.mjs'),'export const build = '+JSON.stringify({
  revision,commit,provider,core:'sha256:'+sha(coreWasm),ui:'sha256:'+sha(uiWasm),coreMathCommit:provenance.commit,compatibility,
})+';\n');

function pngChunk(kind,bytes){
  const label=Buffer.from(kind), length=Buffer.alloc(4), checksum=Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  checksum.writeUInt32BE(crc32(Buffer.concat([label,bytes])));
  return Buffer.concat([length,label,bytes,checksum]);
}
function icon(size){
  const format=Buffer.alloc(13);
  format.writeUInt32BE(size);format.writeUInt32BE(size,4);format[8]=8;format[9]=2;
  const raw=Buffer.alloc(size*(size*3+1));
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)/size, v=(y+.5)/size;
    const edge=Math.hypot(u-.5,v-.5), mallet=Math.hypot(u-.43,v-.51), puck=Math.hypot(u-.64,v-.38);
    let color=[20,28,37];
    if(edge<.405)color=[41,61,75];
    if(edge<.35)color=[208,224,225];
    if(edge<.35 && (Math.abs(v-.5)<.012 || Math.abs(edge-.16)<.009))color=[95,145,174];
    if(mallet<.177) color=mallet<.092?[248,116,95]:[179,50,51];
    if(puck<.063)color=puck<.05?[32,44,54]:[82,116,134];
    raw.set(color,y*(size*3+1)+1+x*3);
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk('IHDR',format),
    pngChunk('IDAT',deflateSync(raw)),pngChunk('IEND',Buffer.alloc(0))]);
}
await mkdir(join(out,'icons'));
for (const [name,size] of [['apple-touch-icon',180],['192',192],['512',512],['maskable',512]]) {
  await writeFile(join(out,'icons',name+'.png'),icon(size));
}
// Every file of the site, so the offline copy cannot miss one: the page
// itself as `./`, and all the others except the worker, which the browser
// keeps on its own. Paths are relative to the worker, so the site works at
// a domain's root or under a path.
async function files(directory,prefix='') {
  const found=[];
  for (const entry of await readdir(directory,{withFileTypes:true})) {
    const path=prefix+entry.name;
    if (entry.isDirectory()) found.push(...await files(join(directory,entry.name),path+'/'));
    else found.push(path);
  }
  return found;
}
const assets=['./',...(await files(out)).filter(file=>file!=='index.html'&&file!=='service-worker.js').sort()];
const worker=join(out,'service-worker.js'), workerBytes=await readFile(worker);
const inventory=await Promise.all(assets.map(file=>readFile(join(out,file==='./'?'index.html':file)).then(sha)));
const version=sha(JSON.stringify([sha(workerBytes),inventory])).slice(0,20);
await writeFile(worker,'const CACHE = '+JSON.stringify('air-hockey-'+version)+';\nconst ASSETS = '+
  JSON.stringify(assets)+';\n'+workerBytes);
