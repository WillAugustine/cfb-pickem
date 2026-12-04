declare const assets: Record<string,string>;
type Statement={bind(...values:unknown[]):Statement,first():Promise<any>,all():Promise<{results:any[]}>,run():Promise<{meta:{changes:number}}>};
type Env={DB:{prepare(sql:string):Statement,batch(queries:Statement[]):Promise<unknown>},ADMIN_SETUP_KEY?:string};
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const random=()=>crypto.randomUUID();
const json=(data:unknown,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...extra}});
function fail(message:string,status=400):never{throw new Response(message,{status})}
const clean=(value:unknown,max=80)=>typeof value==='string' && value.trim().length<=max?value.trim():'';
async function hash(password:string,salt:string){
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256))
}
export default {async fetch(request:Request,env:Env){
 try {
  const url=new URL(request.url),path=url.pathname;
  if(!path.startsWith('/api/')){
    const key=['/','/login','/groups','/sheets','/standings','/admin','/create'].includes(path)?'/':path;
    if(!Object.hasOwn(assets,key))return new Response('Page not found',{status:404});
    if(key==='/fonts/Graduate-Regular.ttf'){
      const bytes=Uint8Array.from(atob(assets[key]),char=>char.charCodeAt(0));
      return new Response(bytes,{headers:{'Content-Type':'font/ttf','Cache-Control':'public, max-age=86400'}});
    }
    if(key==='/fonts/OFL.txt')return new Response(assets[key],{headers:{'Content-Type':'text/plain; charset=utf-8'}});
    return new Response(assets[key],{headers:{'Content-Type':key==='/'?'text/html; charset=utf-8':key.endsWith('css')?'text/css':'text/javascript','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'"}})
  }
  const query=(sql:string,...args:unknown[])=>env.DB.prepare(sql).bind(...args);
  const now=Date.now(),token=(request.headers.get('Cookie')||'').match(/(?:^|; *)session=([a-f0-9-]+)/)?.[1]||'';
  const user=await query('SELECT u.id,u.name,u.admin FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=? AND s.expires>?',token,now).first();
  if(request.method==='GET' && path==='/api/state'){
    const games=(await query('SELECT * FROM games ORDER BY kickoff,id').all()).results;
    const pools=user?(await query('SELECT p.* FROM pools p JOIN members m ON m.pool=p.id WHERE m.uid=? ORDER BY p.name',user.id).all()).results:[];
    const pool=pools.find(p=>p.id===url.searchParams.get('pool'))||pools[0];
    const picks=pool?(await query('SELECT game,side FROM picks WHERE pool=? AND uid=?',pool.id,user.id).all()).results:[];
    const ranks=pool?(await query(`SELECT u.name, COUNT(g.winner) AS graded, SUM(CASE WHEN g.winner=p.side THEN 1 ELSE 0 END) AS points FROM members m JOIN users u ON u.id=m.uid LEFT JOIN picks p ON p.pool=m.pool AND p.uid=u.id LEFT JOIN games g ON g.id=p.game WHERE m.pool=? GROUP BY u.id ORDER BY points DESC,u.name`,pool.id).all()).results:[];
    return json({user,pools,pool,games,picks,ranks,now})
  }
  if(request.method!=='POST')return json({error:'Unknown endpoint'},404);
  if(request.headers.get('Origin')!==url.origin || !request.headers.get('content-type')?.startsWith('application/json'))fail('Request origin rejected',403);
  const raw=await request.text();if(raw.length>8192)fail('Request too large',413);
  const b=JSON.parse(raw),name=clean(b.name,40);
  const cookie=(value:string,age:number)=>'session='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age+(url.protocol==='https:'?'; Secure':'');
  if(path==='/api/register'||path==='/api/login'){
    if(!name || typeof b.password!=='string'||b.password.length>256)fail('Enter your username and password.');
    let uid;
    if(path.endsWith('/register')){
      if(name.length<2||b.password.length<12)fail('Use a username of 2–40 characters and a password of at least 12 characters.');
      uid=random();const salt=random();
      const result=await query('INSERT OR IGNORE INTO users(id,name,salt,hash) VALUES(?,?,?,?)',uid,name,salt,await hash(b.password,salt)).run();
      if(!result.meta.changes)fail('That username is taken.',409)
    }else{
      const row=await query('SELECT * FROM users WHERE name=?',name).first();
      if(await hash(b.password,row?.salt||'invalid-user')!==row?.hash)fail('Username or password is incorrect.',401);
      uid=row.id
    }
    const session=random()+random();
    await query('INSERT INTO sessions VALUES(?,?,?)',session,uid,now+604800000).run();
    return json({ok:true},200,{'Set-Cookie':cookie(session,604800)})
  }
  if(!user)fail('Sign in to continue.',401);
  if(path==='/api/logout'){await query('DELETE FROM sessions WHERE token=?',token).run();return json({ok:true},200,{'Set-Cookie':cookie('',0)})}
  if(path==='/api/claim'){
    if(!env.ADMIN_SETUP_KEY||env.ADMIN_SETUP_KEY.length<24||b.key!==env.ADMIN_SETUP_KEY)fail('Admin key rejected.',403);
    await query('UPDATE users SET admin=1 WHERE id=?',user.id).run();return json({ok:true})
  }
  if(path==='/api/create'){
    if(!name)fail('Enter a group name.');
    const id=random();
    await env.DB.batch([query('INSERT INTO pools VALUES(?,?,?)',id,name,random().replaceAll('-','').slice(0,12).toUpperCase()),query('INSERT INTO members VALUES(?,?)',id,user.id)]);
    return json({pool:id})
  }
  if(path==='/api/join'){
    const pool=await query('SELECT id FROM pools WHERE code=?',clean(b.code,24).toUpperCase()).first();if(!pool)fail('Check your group code.');
    await query('INSERT OR IGNORE INTO members VALUES(?,?)',pool.id,user.id).run();return json({pool:pool.id})
  }
  if(path==='/api/pick'){
    if(!['away','home'].includes(b.side))fail('Choose a team.');
    const saved=await query(`INSERT INTO picks SELECT m.pool,m.uid,g.id,? FROM members m JOIN games g ON g.id=? WHERE m.pool=? AND m.uid=? AND g.kickoff>? AND g.winner IS NULL ON CONFLICT(pool,uid,game) DO UPDATE SET side=excluded.side`,b.side,clean(b.game),clean(b.pool),user.id,Date.now()).run();
    if(!saved.meta.changes)fail('This game is locked or your group is unavailable.',409);return json({ok:true})
  }
  if(!user.admin)fail('Admin access required.',403);
  if(path==='/api/game'){
    const bowl=clean(b.bowl),away=clean(b.away),home=clean(b.home),kickoff=Number(b.kickoff);
    if(!bowl||!away||!home||away.toLowerCase()===home.toLowerCase()||!Number.isSafeInteger(kickoff)||kickoff<=now||kickoff>8640000000000000)fail('Enter a bowl, two different teams and a future kickoff.');
    await query('INSERT INTO games VALUES(?,?,?,?,?,NULL)',random(),bowl,away,home,kickoff).run();return json({ok:true})
  }
  if(path==='/api/result'){
    if(!['away','home'].includes(b.side))fail('Choose a winner.');
    if(!(await query('UPDATE games SET winner=? WHERE id=? AND kickoff<=?',b.side,clean(b.game),now).run()).meta.changes)fail('Results open at kickoff.');
    return json({ok:true})
  }
  return json({error:'Unknown endpoint'},404)
 }catch(e){return e instanceof Response?json({error:await e.text()},e.status):json({error:e instanceof SyntaxError?'Invalid request.':'Could not complete request.'},e instanceof SyntaxError?400:500)}
}};
