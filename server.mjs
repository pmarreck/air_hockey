import {createServer as http} from 'node:http';
import {createServer as https} from 'node:https';
import {execFile} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, extname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

const encodeQr = promisify(execFile);
const token = () => randomBytes(16).toString('base64url');
const validToken = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{22}$/.test(x);
const maxBody = 16384;
const lifespan = 15 * 60_000;
const media = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8',
  '.json':'application/json','.webmanifest':'application/manifest+json',
  '.wasm':'application/wasm','.png':'image/png','.txt':'text/plain; charset=utf-8',
  '.c':'text/plain; charset=utf-8','.h':'text/plain; charset=utf-8','.patch':'text/plain; charset=utf-8',
  // License files named without an extension, such as LICENSE.
  '':'text/plain; charset=utf-8'};

function send(res,status,body,type='application/json') {
  res.writeHead(status, {'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
const error = (res,status,message) => send(res,status,{error:message});

async function description(req,type) {
  let buffer = Buffer.alloc(0);
  for await (const chunk of req) {
    if (buffer.length+chunk.length > maxBody) throw new Error('Signaling message is too large');
    buffer=Buffer.concat([buffer,chunk]);
  }
  const data = JSON.parse(buffer.toString());
  if (data?.type !== type || typeof data.sdp !== 'string' || !data.sdp.startsWith('v=0') || data.sdp.length>14000) {
    throw new Error('Invalid session description');
  }
  return {type,sdp:data.sdp};
}

export function matchmaker({now=Date.now}={}) {
  const rooms = new Map();
  const find = room => {
    const entry=rooms.get(room);
    if (entry && entry.expires>now()) return entry;
    rooms.delete(room);
    return null;
  };
  return {
    find,
    create(offer) {
      for (const id of rooms.keys()) find(id);
      if (rooms.size >= 64) return null;
      const room = token(), host = token();
      rooms.set(room,{host,offer,answer:null,expires:now()+lifespan});
      return {room,host};
    },
  };
}

export async function makeServer({root=fileURLToPath(new URL('./web/',import.meta.url)), publicOrigin, tls, rooms=matchmaker()}={}) {
  if (publicOrigin) {
    const origin = new URL(publicOrigin);
    if (!['http:','https:'].includes(origin.protocol) || origin.origin !== publicOrigin) {
      throw new Error('AH_PUBLIC_ORIGIN must be an HTTP(S) origin without a path or trailing slash');
    }
  }
  const files = new Map();
  for (const entry of await readdir(root,{recursive:true})) {
    const pathname = join(root,entry), type = media[extname(entry)];
    if (type && (await stat(pathname)).isFile()) files.set('/'+entry,{pathname,type});
  }
  const inviteUrl=(req,room)=>new URL('/?join='+room,publicOrigin ?? new URL((tls?'https://':'http://')+req.headers.host).origin).href;
  const handle = async (req,res) => {
    try {
      const url = new URL(req.url,'http://local');
      if (url.origin !== 'http://local') return error(res,400,'Invalid request path');
      if (req.method==='POST' && url.pathname==='/api/rooms') {
        const room = rooms.create(await description(req,'offer'));
        return room ? send(res,201,{...room,invite:inviteUrl(req,room.room)}) : error(res,503,'The pairing service is busy');
      }
      if (url.pathname.startsWith('/api/')) {
        const [, ,segment,room,action] = url.pathname.split('/');
        const canonical='/api/rooms/'+room+'/'+action;
        if (segment!=='rooms' || url.pathname!==canonical || !validToken(room)) return error(res,404,'Invite not found');
        const entry = rooms.find(room);
        if (!entry) return error(res,404,'Invite expired or unknown');
        if (action==='offer' && req.method==='GET') return send(res,200,entry.offer);
        if (action==='answer' && req.method==='POST') {
          if (entry.answer) return error(res,409,'This invite already has a guest');
          const answer=await description(req,'answer');
          if (entry.answer) return error(res,409,'This invite already has a guest');
          entry.answer=answer;
          return send(res,201,{accepted:true});
        }
        if (action==='answer' && req.method==='GET') {
          if (req.headers.authorization!=='Bearer '+entry.host) return error(res,403,'Host token required');
          return send(res,200,entry.answer);
        }
        if (action==='qr' && req.method==='GET') {
          const invite = inviteUrl(req,room);
          const {stdout} = await encodeQr('qrencode',['-t','PNG','-s','7','-m','4','-o','-',invite],{encoding:'buffer',maxBuffer:256*1024});
          return send(res,200,stdout,'image/png');
        }
        return error(res,404,'Pairing route not found');
      }
      const file = files.get(url.pathname==='/'?'/index.html':url.pathname);
      if (!file || !['HEAD','GET'].includes(req.method)) return error(res,404,'File not found');
      const body = req.method === 'HEAD' ? null : await readFile(file.pathname);
      return send(res,200,body,file.type);
    } catch (problem) {
      if (!res.headersSent && !res.destroyed) {
        const bad = problem instanceof SyntaxError || /Signaling message|Invalid session/.test(problem.message);
        error(res,bad?400:500,bad?'Invalid signaling message':'Request failed');
      }
    }
  };
  return tls ? https(tls,handle) : http(handle);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const {AH_TLS_CERT:cert,AH_TLS_KEY:key,AH_PUBLIC_ORIGIN:publicOrigin} = process.env;
  if (Boolean(cert)!==Boolean(key)) throw new Error('Set both AH_TLS_CERT and AH_TLS_KEY');
  const tls = cert && {cert:await readFile(cert),key:await readFile(key)};
  const server = await makeServer({publicOrigin,tls});
  const port = Number(process.env.AH_PORT ?? 8080), host = process.env.AH_HOST ?? '127.0.0.1';
  server.listen(port,host,() => console.log('Air Hockey listening at '+(tls?'https':'http')+'://'+host+':'+server.address().port));
}
