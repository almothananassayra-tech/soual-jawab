'use strict';
// Anonymous usage counts for سؤال جواب: visits, games, games in progress.
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),{Pool}=require('pg');
const KEY=process.env.ADMIN_KEY||'',ORIGIN=process.env.ALLOW_ORIGIN||'https://soual-jawab.onrender.com',TZ='Asia/Kuwait';
const db=new Pool({connectionString:process.env.DATABASE_URL,max:4});
if(db.on)db.on('error',e=>console.error('db',e.message));
const PAGE=fs.readFileSync(path.join(__dirname,'admin.html'));
const SCHEMA=`create table if not exists visits(uid text not null,at timestamptz not null default now(),device text,country text,jo boolean);
create index if not exists visits_at on visits(at);create index if not exists visits_uid on visits(uid);
create table if not exists games(uid text not null,gid text not null,started timestamptz not null default now(),seen timestamptz not null default now(),done boolean not null default false,n int not null default 0,a int,b int,cats jsonb,device text,country text,jo boolean,primary key(uid,gid));
alter table games add column if not exists s3 int;
create index if not exists games_seen on games(seen);`;
let ready=null;const init=()=>ready=ready||db.query(SCHEMA).catch(e=>{ready=null;throw e});
// simple in-memory limits, per address
const hits=new Map();setInterval(()=>hits.clear(),60000).unref();
const over=(k,max)=>{let n=(hits.get(k)||0)+1;hits.set(k,n);return n>max};
const ipOf=q=>String(q.headers['cf-connecting-ip']||q.headers['x-forwarded-for']||q.socket.remoteAddress||'').split(',')[0].trim();
const body=q=>new Promise((ok,no)=>{let s='',n=0;q.on('data',c=>{n+=c.length;if(n>4096){no(Object.assign(new Error('big'),{code:413}));q.destroy()}else s+=c});q.on('end',()=>ok(s));q.on('error',no)});
const int=(v,lo,hi)=>Number.isInteger(v)&&v>=lo&&v<=hi?v:0;
async function event(q){
 let x;try{x=JSON.parse(await body(q))}catch(e){return 400}
 if(!x||typeof x!=='object'||!/^[a-f0-9]{16}$/.test(x.u)||!['visit','start','beat','end'].includes(x.t))return 400;
 let dev=['tv','tablet','phone','computer'].includes(x.dev)?x.dev:null,cc=/^[A-Z]{2}$/.test(q.headers['cf-ipcountry']||'')?q.headers['cf-ipcountry']:null,jo=x.jo===true;
 await init();
 if(x.t==='visit'){await db.query('insert into visits(uid,device,country,jo) values($1,$2,$3,$4)',[x.u,dev,cc,jo]);return 204}
 if(!/^\d{10,16}$/.test(x.g))return 400;
 let cats=Array.isArray(x.cats)?x.cats.slice(0,9).map(c=>String(c).slice(0,30)):[];
 await db.query(`insert into games(uid,gid,done,n,a,b,cats,device,country,jo,s3) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)
 on conflict(uid,gid) do update set seen=now(),done=games.done or excluded.done,n=excluded.n,a=excluded.a,b=excluded.b,s3=excluded.s3,jo=excluded.jo`,[x.u,x.g,x.t==='end',int(x.n,0,54),int(x.a,-1e6,1e6),int(x.b,-1e6,1e6),JSON.stringify(cats),dev,cc,jo,x.c==null?null:int(x.c,-1e6,1e6)]);
 return 204
}
const ACTIVE="not done and seen>now()-interval '3 minutes'",DAY=c=>`(${c} at time zone '${TZ}')::date`;
async function stats(){
 await init();const one=async s=>(await db.query(s)).rows;
 let [[t],active,recent,days,cats,devices,countries]=await Promise.all([
 one(`select (select count(distinct uid)::int from visits) users,(select count(*)::int from visits) visits,(select count(distinct uid)::int from visits where ${DAY('at')}=${DAY('now()')}) users_today,(select count(*)::int from games) games,(select count(*)::int from games where ${DAY('started')}=${DAY('now()')}) games_today,(select count(*)::int from games where done) finished,(select count(*)::int from games where ${ACTIVE}) active,(select count(*)::int from (select uid from visits group by uid having count(distinct ${DAY('at')})>1) z) returning_users`),
 one(`select left(uid,4) who,started,seen,n,a,b,s3,cats,device,country,jo from games where ${ACTIVE} order by started desc limit 50`),
 one(`select left(uid,4) who,started,seen,done,n,a,b,s3,cats,device,country,jo from games order by started desc limit 200`),
 one(`select to_char(d,'YYYY-MM-DD') as day,(select count(distinct uid)::int from visits where ${DAY('at')}=d::date) users,(select count(*)::int from games where ${DAY('started')}=d::date) games from generate_series(${DAY('now()')}-13,${DAY('now()')},interval '1 day') d order by d desc`),
 one(`select c as name,count(*)::int n from games,jsonb_array_elements_text(cats) c group by c order by n desc,c limit 15`),
 one(`select coalesce(device,'?') as name,count(distinct uid)::int n from visits group by 1 order by n desc`),
 one(`select coalesce(country,'?') as name,count(distinct uid)::int n from visits group by 1 order by n desc limit 12`)]);
 return{now:new Date(),total:t,active,recent,days,cats,devices,countries}
}
const same=(a,b)=>{let h=s=>crypto.createHash('sha256').update(s).digest();return crypto.timingSafeEqual(h(a),h(b))};
const srv=http.createServer(async(q,s)=>{
 let u=q.url.split('?')[0],ip=ipOf(q),json=(c,o)=>{s.writeHead(c,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});s.end(JSON.stringify(o))};
 try{
  if(u==='/healthz'){s.writeHead(200);return s.end('ok')}
  if(u==='/e'){
   let h={'Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin'};
   if(q.method!=='POST'||q.headers.origin!==ORIGIN){s.writeHead(q.method==='POST'?403:405,h);return s.end()}
   if(over('e'+ip,120)){s.writeHead(429,h);return s.end()}
   let c=await event(q);s.writeHead(c,h);return s.end()
  }
  if(u==='/api/stats'){
   if(over('a'+ip,30))return json(429,{error:'slow down'});
   let k=String(q.headers.authorization||'').replace(/^Bearer /,'');
   if(!KEY||!same(k,KEY))return json(401,{error:'key'});
   return json(200,await stats())
  }
  if(u==='/'&&q.method==='GET'){s.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';connect-src 'self'"});return s.end(PAGE)}
  s.writeHead(404);s.end()
 }catch(e){console.error(u,e.message);if(!s.headersSent)s.writeHead(e.code===413?413:500);s.end()}
});
srv.listen(process.env.PORT||3000,()=>console.log('up'));
