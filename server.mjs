// Serves the built site for local play and testing. The game needs nothing
// from a server but its files: players pair by exchanging codes, and the
// match runs directly between their devices, so any static host (such as
// GitHub Pages) serves it the same way.
import {createServer as http} from 'node:http';
import {createServer as https} from 'node:https';
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, extname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const media = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.txt':'text/plain; charset=utf-8',
  '.c':'text/plain; charset=utf-8','.h':'text/plain; charset=utf-8','.patch':'text/plain; charset=utf-8',
  // License files named without an extension, such as LICENSE.
  '':'text/plain; charset=utf-8'};

function send(res,status,body,type) {
  res.writeHead(status, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(body);
}

// `base` is the path the site is served under, such as '/air_hockey/' for a
// GitHub Pages project site; the default serves it at the root.
export async function makeServer({root=fileURLToPath(new URL('./web/',import.meta.url)), tls, base='/'}={}) {
  const files = new Map();
  for (const entry of await readdir(root,{recursive:true})) {
    const pathname = join(root,entry), type = media[extname(entry)];
    if (type && (await stat(pathname)).isFile()) files.set(base+entry,{pathname,type});
  }
  const handle = async (req,res) => {
    try {
      const url = new URL(req.url,'http://local');
      const file = url.origin === 'http://local' && files.get(url.pathname===base?base+'index.html':url.pathname);
      if (!file || !['HEAD','GET'].includes(req.method)) return send(res,404,'File not found','text/plain; charset=utf-8');
      return send(res,200,req.method === 'HEAD' ? null : await readFile(file.pathname),file.type);
    } catch {
      if (!res.headersSent && !res.destroyed) send(res,500,'Request failed','text/plain; charset=utf-8');
    }
  };
  return tls ? https(tls,handle) : http(handle);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const {AH_TLS_CERT:cert,AH_TLS_KEY:key} = process.env;
  if (Boolean(cert)!==Boolean(key)) throw new Error('Set both AH_TLS_CERT and AH_TLS_KEY');
  const tls = cert && {cert:await readFile(cert),key:await readFile(key)};
  const server = await makeServer({tls});
  const port = Number(process.env.AH_PORT ?? 8080), host = process.env.AH_HOST ?? '127.0.0.1';
  server.listen(port,host,() => console.log('Air Hockey listening at '+(tls?'https':'http')+'://'+host+':'+server.address().port));
}
