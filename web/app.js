const main=document.querySelector('#main'),status=document.querySelector('#status'),path=location.pathname;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state,register=false,busy=false;
const fmt=ms=>new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York',timeZoneName:'short'});
const action=(url,label)=>'<a class="button" href="'+url+'">'+label+'</a>';
const field=(label,name,type='text',extra='')=>'<label>'+label+'<input required type="'+type+'" name="'+name+'" '+extra+'></label>';
const form=(op,body,label)=>'<form data-op="'+op+'">'+body+'<button>'+label+'</button></form>';
const panel=(title,body)=>'<section class="panel"><h2>'+title+'</h2>'+body+'</section>';
const head=title=>'<div class="top"><h1>'+title+'</h1></div>';
async function refresh(){
 const pool=localStorage.getItem('activePool')||'';
 const res=await fetch('/api/state?pool='+encodeURIComponent(pool));if(!res.ok)throw Error('Could not load the bowl board. Refresh to retry.');
 state=await res.json();render()
}
function games(interactive){
 if(!state.games.length)return '<p class="muted">No bowl games scheduled yet.</p>';
 return state.games.map(g=>{
 const selected=state.picks.find(p=>p.game===g.id)?.side;
 const locked=g.kickoff<=Date.now()||g.winner;
 return '<article class="game"><div class="row"><h3>'+esc(g.bowl)+'</h3><span class="tag">'+(g.winner?'Final':locked?'Locked':'Open')+'</span></div><small>'+esc(fmt(g.kickoff))+'</small><div class="choices">'+['away','home'].map(side=>'<button class="'+(selected===side?'chosen':'secondary')+'" aria-pressed="'+(selected===side)+'" data-game="'+esc(g.id)+'" data-side="'+side+'" '+(!interactive||locked?'disabled':'')+'>'+esc(g[side])+(g.winner===side?' · Winner':'')+'</button>').join('')+'</div></article>'
 }).join('')
}
function board(){
 const rows=state.ranks;let place=0;
 return '<section class="panel scoreboard"><h2>Scoreboard</h2><small>'+esc(state.pool?.name||'Group standings')+'</small>'+(rows.length?'<table><thead><tr><th>Rank</th><th>Player</th><th>Pts</th></tr></thead><tbody>'+rows.map((r,i)=>{if(!i||r.points!==rows[i-1].points)place=i+1;return '<tr><td>'+place+'</td><td>'+esc(r.name)+'</td><td class="digits">'+r.points+'</td></tr>'}).join('')+'</tbody></table>':'<p class="gap">Join a group to see the standings.</p>')+'</section>'
}
function groupSelect(){return state.pools.length?'<label class="noprint">Active group<select id="pool">'+state.pools.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===state.pool.id?'selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></label>':''}
function auth(){return head(register?'Create account':'Sign in')+'<div class="panel auth">'+form(register?'register':'login',field('Username','name','text','autocomplete="username" maxlength="40"')+field('Password','password','password',register?'minlength="12" autocomplete="new-password" placeholder="At least 12 characters"':'autocomplete="current-password"'),register?'Create account':'Sign in')+'<button class="quiet gap" data-action="auth">'+(register?'Already registered? Sign in':'New player? Create an account')+'</button></div>'}
function render(){
 const u=state.user,p=state.pool;
 document.querySelector('#account').innerHTML=u?esc(u.name)+' <button class="quiet" data-action="logout">Sign out</button>':action('/login','Sign in');
 document.querySelectorAll('nav a').forEach(a=>{if(a.pathname===path)a.setAttribute('aria-current','page')});
 if(path==='/'){
 const upcoming=state.games.find(game=>game.kickoff>state.now && !game.winner);
 const nextGame=upcoming
   ? '<h2>'+esc(upcoming.bowl)+'</h2><p>'+esc(upcoming.away)+' vs. '+esc(upcoming.home)+'</p><small>'+esc(fmt(upcoming.kickoff))+'</small>'
   : '<h2>Schedule pending</h2><p>The commissioner hasn’t posted the next kickoff yet.</p>';
 const destination=!u?'/login':p?'/sheets':'/groups';
 const label=!u?'Sign in to play':p?'Open my sheet':'Find a group';
 main.innerHTML='<section class="masthead"><div><span class="eyebrow">College football pick’em</span><h1>Bowl Board</h1><p>Your bowl picks and group standings.</p>'+action(destination,label)+'</div><aside class="next-game"><span class="eyebrow">Next kickoff</span>'+nextGame+'</aside></section><div class="grid">'+panel('Bowl schedule',games(false))+'<aside>'+board()+'<p class="rules">One point per correct winner. Picks lock at kickoff.</p></aside></div>';return
 }
 if(!u){main.innerHTML=auth();return}
 if(path==='/login'){location.replace('/groups');return}
 if(path==='/groups'||path==='/create'){
 main.innerHTML=head('Groups')+panel('My groups',p?groupSelect()+'<p class="gap">Invite code for '+esc(p.name)+' <strong>'+esc(p.code)+'</strong></p>'+action('/sheets','Open group sheet'):'Create a group or enter an invite code to join your friends.')+'<div class="grid">'+panel('Create a group',form('create',field('Group name','name','text','maxlength="40"'),'Create group'))+panel('Join a group',form('join',field('Invite code','code'),'Join group'))+'</div>';return
 }
 if(path==='/admin'){
 main.innerHTML=head('Commissioner')+(u.admin?panel('Schedule a bowl',form('game',field('Bowl name','bowl')+field('Visiting team','away')+field('Home team','home')+field('Kickoff in your local time','kickoff','datetime-local'),'Add game'))+panel('Record results',state.games.filter(g=>g.kickoff<=Date.now()).map(g=>form('result','<input type="hidden" name="game" value="'+esc(g.id)+'"><label>'+esc(g.bowl)+'<select name="side">'+['away','home'].map(s=>'<option value="'+s+'" '+(g.winner===s?'selected':'')+'>'+esc(g[s])+'</option>').join('')+'</select></label>','Save winner')).join('')||'Results open at kickoff.'):panel('Admin access',form('claim',field('Commissioner setup key','key','password'),'Enable admin access')));return
 }
 const title=path==='/standings'?'Standings':'My pick sheet';
 main.innerHTML=head(title)+(!p?panel('Join your group','<p>Start a group or enter an invite code to play.</p>'+action('/groups','Open groups')):groupSelect()+(path==='/standings'?'<div class="gap">'+board()+'</div>':'<div class="sectionhead"><div><h2>'+esc(p.name)+'</h2><span>'+esc(u.name)+' · '+state.picks.length+' of '+state.games.length+' picks saved</span></div><button class="secondary noprint" data-action="print">Print / PDF</button></div>'+panel('Game picks','<p class="noprint muted">Select a team to submit your pick. Change it any time before kickoff.</p>'+games(true))))
}
async function mutate(op,body){
 if(busy)return;busy=true;
 try{
 const r=await fetch('/api/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();
 if(!r.ok)throw Error(d.error||'Request failed.');if(d.pool)localStorage.setItem('activePool',d.pool);
 if(op==='logout'){location.assign('/');return}
 if(['login','register'].includes(op)&&path==='/login'){location.replace('/groups');return}
 await refresh();status.textContent=op==='pick'?'Pick saved.':'Saved.';
 setTimeout(()=>{if(status.textContent.endsWith('aved.'))status.textContent=''},2500)
 }catch(e){status.textContent=e.message}finally{busy=false}
}
document.addEventListener('submit',e=>{e.preventDefault();const f=e.target,data=Object.fromEntries(new FormData(f));if(f.dataset.op==='game')data.kickoff=new Date(data.kickoff).getTime();mutate(f.dataset.op,data)});
document.addEventListener('change',e=>{if(e.target.id==='pool'){localStorage.setItem('activePool',e.target.value);refresh().catch(e=>status.textContent=e.message)}});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.game)mutate('pick',{game:b.dataset.game,side:b.dataset.side,pool:state.pool.id});
 if(b.dataset.action==='auth'){register=!register;render()}
 if(b.dataset.action==='print')window.print();
 if(b.dataset.action==='logout')mutate('logout',{})
});
document.querySelector('footer').innerHTML+=' · <a href="/admin">Commissioner</a>';
refresh().catch(e=>main.textContent=e.message);
