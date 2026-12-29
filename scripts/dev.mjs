// Disposable Supabase development environment. The database has no host port.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer, request} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {localConfig} from '../js/environment.mjs';
const cwd=fileURLToPath(new URL('../',import.meta.url));
const env={...process.env,DEV_PASSWORD:randomBytes(32).toString('hex'),DEV_JWT:randomBytes(48).toString('hex')};
function compose(args,input){
  return execFileSync('docker',['compose','--progress','plain','-f','scripts/compose.yaml','--project-name','malta-ride-sandbox',...args],
    {cwd,env,input,stdio:['pipe','pipe','inherit'],encoding:'utf8'});
}
function close(){
  compose(['down','--timeout','3']);
}
if(compose(['ps','-aq']).trim()) throw new Error('A development stack already exists. Stop the previous session first.');
process.on('exit',close);
process.on('SIGINT',()=>process.exit());
process.on('SIGTERM',()=>process.exit());
compose(['up','--wait','db']);
// The optional phone notification prototype is deliberately outside this release.
const baseline=(await readdir(cwd+'supabase')).filter(path=>/^0[1-4]_\w+\.sql$/.test(path)).sort();
const migrations=(await readdir(cwd+'supabase/migrations')).filter(path=>/^\d+_\w+\.sql$/.test(path)).sort();
let sql=String.raw`\getenv pass POSTGRES_PASSWORD
alter role authenticator password :'pass';
alter role supabase_auth_admin password :'pass';
set role postgres;
set search_path=public,extensions;
`;
for(const path of [...baseline,...migrations.map(file=>'migrations/'+file)])
  sql+=await readFile(cwd+'supabase/'+path,'utf8')+'\n';
compose(['exec','-T','db','psql','-Xq','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d','postgres'],sql);
compose(['up','--wait','auth','rest']);
for(const url of ['http://127.0.0.1:55323/health','http://127.0.0.1:55324/locations?limit=1']){
  for(let i=0;;i++){
    if(await fetch(url).then(r=>r.ok,()=>false))break;
    if(i===40)throw new Error('Local service unavailable: '+url);
    await delay(500);
  }
}
const {url,key}=localConfig({API_URL:'http://127.0.0.1:55321',ANON_KEY:'local-anonymous'});
const config=JSON.stringify({API_URL:url,ANON_KEY:key});
const origin='http://127.0.0.1:5173';
createServer((req,res)=>{
  const match=req.url.match(/^\/(auth|rest)\/v1(\/.*)$/);
  if(!match||req.headers.host!=='127.0.0.1:55321'||(req.headers.origin&&req.headers.origin!==origin))
    return res.writeHead(403).end();
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Methods','GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD');
  res.setHeader('Access-Control-Allow-Headers','authorization,apikey,content-type,prefer,x-client-info,accept-profile,content-profile,x-supabase-api-version,range');
  if(req.method==='OPTIONS')return res.writeHead(204).end();
  const headers={...req.headers};
  if(headers.authorization==='Bearer '+key)delete headers.authorization;
  const upstream=request({hostname:'127.0.0.1',port:match[1]==='auth'?55323:55324,
    path:match[2],method:req.method,headers},result=>{
    delete result.headers['access-control-allow-origin'];
    res.writeHead(result.statusCode,result.headers);
    result.pipe(res);
  });
  upstream.on('error',()=>res.writeHead(502).end());
  req.pipe(upstream);
}).listen(55321,'127.0.0.1');
const types={html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',
  svg:'image/svg+xml',webmanifest:'application/manifest+json'};
createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.headers.host!=='127.0.0.1:5173'||req.method!=='GET') return res.writeHead(403).end();
  const file=req.url.split('?')[0].slice(1)||'index.html';
  if(file==='dev-config.json') return res.writeHead(200,{'Content-Type':'application/json'}).end(config);
  if(!/^(index\.html|manifest\.webmanifest|sw\.js|icon\.svg|css\/styles\.css|js\/[\w-]+\.m?js)$/.test(file))
    return res.writeHead(404).end();
  try {
    const data=await readFile(new URL('../'+file,import.meta.url));
    res.writeHead(200,{'Content-Type':types[file.split('.').at(-1)]}).end(data);
  } catch {res.writeHead(404).end();}
}).listen(5173,'127.0.0.1',()=>console.log('Development only: '+origin+' (temporary data, Ctrl+C to stop)'));
