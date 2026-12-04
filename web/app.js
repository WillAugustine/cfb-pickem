const main = document.querySelector('#main');
const status = document.querySelector('#status');
const path = location.pathname;
const sections = ['Money Line', 'Over/Under', 'Spreads', 'College Football Playoffs'];
const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', timeZoneName: 'short',
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
});
const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
const link = (url, label) => '<a class="button" href="'+url+'">'+label+'</a>';
const heading = title => '<div class="top"><h1>'+title+'</h1></div>';
const panel = (title, content) => '<section class="panel"><h2>'+title+'</h2>'+content+'</section>';
const form = (op, fields, label) => '<form data-op="'+op+'">'+fields+'<button>'+label+'</button></form>';
const field = (label, name, type='text', attributes='') =>
  '<label>'+label+'<input name="'+name+'" type="'+type+'" required '+attributes+'></label>';
let state, registering = false, busy = false;

async function refresh() {
  const id = localStorage.getItem('activeSheet') || '';
  const response = await fetch('/api/state?sheet='+encodeURIComponent(id));
  if (!response.ok) throw Error('Could not load the bowl board. Refresh to retry.');
  state = await response.json();
  render();
}

function matchup(game, interactive) {
  const selected = interactive ? state.picks.find(pick => pick.game === game.id)?.side : null;
  const locked = game.kickoff <= Date.now() || game.winner;
  const teams = ['away','home'].map(side => {
    const chosen = selected === side;
    const fact = game[side+'_fact'];
    return '<div class="team"><button class="'+(chosen?'chosen':'secondary')+'" aria-pressed="'+chosen+
      '" data-game="'+esc(game.id)+'" data-side="'+side+'" '+(!interactive||locked?'disabled':'')+'>'+
      esc(game[side])+(game.winner===side?' <span class="noprint">· Winner</span>':'')+'</button>'+
      (fact?'<small class="team-fact">'+esc(fact)+'</small>':'')+'</div>';
  }).join('');
  return '<article class="game"><div class="row"><h4>'+esc(game.bowl)+'</h4>'+
    '<span class="tag noprint">'+(game.winner?'Final':locked?'Locked':'Open')+'</span></div>'+
    '<small>'+esc(eastern.format(game.kickoff))+'</small><div class="choices">'+teams+'</div></article>';
}

function schedule(interactive) {
  if (!state.games.length) return '<p class="muted">No bowl games scheduled yet.</p>';
  const grouped = new Map(sections.map(name => [name, []]));
  for (const game of state.games) {
    if (!grouped.has(game.section)) grouped.set(game.section, []);
    grouped.get(game.section).push(game);
  }
  return [...grouped].filter(([,games]) => games.length).map(([name,games]) =>
    '<section class="matchup-section"><h3>'+esc(name)+'</h3>'+
    games.map(game => matchup(game, interactive)).join('')+'</section>').join('');
}

function board() {
  let rank = 0;
  const rows = state.ranks.map((entry,index) => {
    if (index === 0 || entry.points !== state.ranks[index-1].points) rank = index+1;
    return '<tr><td>'+rank+'</td><td>'+esc(entry.name)+'<small class="team-fact">'+esc(entry.owner)+
      '</small></td><td class="digits">'+entry.points+'</td><td class="digits">'+entry.remaining+'</td></tr>';
  }).join('');
  const content = rows
    ? '<table><thead><tr><th scope="col">Rank</th><th scope="col">Sheet</th><th scope="col">Pts</th>'+
      '<th scope="col">Possible points remaining</th></tr></thead><tbody>'+rows+'</tbody></table>'+
      '<small>Remaining points count saved picks in games without a recorded winner.</small>'
    : '<p class="gap">'+(state.user?'Sheets appear after their first saved pick.':'Sign in to see league standings.')+'</p>';
  return '<section class="panel scoreboard"><h2>Scoreboard</h2>'+content+'</section>';
}

function auth() {
  const title = registering ? 'Create account' : 'Sign in';
  const password = registering ? 'minlength="12" autocomplete="new-password"' : 'autocomplete="current-password"';
  return heading(title)+'<div class="panel auth">'+form(registering?'register':'login',
    field('Username','name','text','autocomplete="username" maxlength="40"')+
    field('Password','password','password',password),title)+'<button class="quiet gap" data-action="auth">'+
    (registering?'Already registered? Sign in':'New player? Create an account')+'</button></div>';
}

function detailsFields(game={}) {
  const section = '<label>Section<input name="section" list="sheet-sections" maxlength="60" value="'+
    esc(game.section||'Money Line')+'" required></label>';
  const facts = ['away','home'].map(side => '<label>'+esc(game[side]||(side==='away'?'Visiting team':'Home team'))+
    ' fun fact<textarea name="'+side+'Fact" maxlength="400" rows="2">'+esc(game[side+'_fact'])+'</textarea></label>');
  return section+facts.join('');
}

function gameId(game) {
  return '<input type="hidden" name="game" value="'+esc(game.id)+'">';
}

function admin() {
  const title = heading('Commissioner');
  if (!state.user.admin) return title+panel('Admin access',
    form('claim',field('Commissioner setup key','key','password'),'Enable admin access'));
  const sectionList = '<datalist id="sheet-sections">'+sections.map(name=>'<option value="'+esc(name)+'"></option>').join('')+'</datalist>';
  const addGame = form('game',field('Bowl name','bowl')+field('Visiting team','away')+field('Home team','home')+
    field('Kickoff in your local time','kickoff','datetime-local')+detailsFields(),'Add game');
  const edits = state.games.map(game => '<details><summary>'+esc(game.bowl)+'</summary>'+
    form('game-details',gameId(game)+detailsFields(game),'Save details')+'</details>').join('');
  const results = state.games.filter(game=>game.kickoff<=Date.now()).map(game=>{
    const teams = ['away','home'].map(side=>'<option value="'+side+'" '+(game.winner===side?'selected':'')+'>'+esc(game[side])+'</option>');
    return form('result',gameId(game)+'<label>'+esc(game.bowl)+'<select name="side">'+teams.join('')+'</select></label>','Save winner');
  }).join('');
  return title+sectionList+panel('Schedule a bowl',addGame)+panel('Matchup details',edits||'Add a game to edit its details.')+
    panel('Record results',results||'Results open at kickoff.');
}

function sheetsPage() {
  const {sheet,sheets,user,games,picks} = state;
  const options = sheets.map(entry => '<option value="'+esc(entry.id)+'" '+(entry.id===sheet?.id?'selected':'')+'>'+esc(entry.name)+'</option>');
  const select = options.length ? '<label>Select a sheet<select id="sheet">'+options.join('')+'</select></label>' : '';
  const create = form('sheet',field('New sheet name','name','text','maxlength="40"'),'Create sheet');
  const details = sheet ? '<h2>'+esc(sheet.name)+'</h2><p>Sheet owner: '+esc(user.name)+' · '+picks.length+
    ' of '+games.length+' picks saved</p>' : '<p>Create a named sheet to start making picks.</p>';
  const print = '<div class="tools noprint"><button class="secondary" data-action="print-blank">Print blank sheet</button>'+
    (sheet?'<button class="secondary" data-action="print">Print saved sheet</button>':'')+'</div>';
  return heading('My pick sheets')+'<div class="noprint">'+panel('Your sheets',select+create)+'</div>'+
    '<div class="sectionhead"><div class="saved-sheet-details">'+details+'</div><div class="blank-sheet-details printonly">'+
    '<h2>Blank pick sheet</h2><p>Sheet name: ____________________ &nbsp; Sheet owner: ____________________</p></div>'+print+'</div>'+
    panel('Game picks','<p class="noprint muted">Each selection is saved to this sheet. Picks lock at kickoff.</p>'+schedule(Boolean(sheet)));
}

function home() {
  const upcoming = state.games.find(game=>game.kickoff>state.now && !game.winner);
  const next = upcoming ? '<h2>'+esc(upcoming.bowl)+'</h2><p>'+esc(upcoming.away)+' vs. '+esc(upcoming.home)+
    '</p><small>'+esc(eastern.format(upcoming.kickoff))+'</small>' : '<h2>Schedule pending</h2>';
  return '<section class="masthead"><div><span class="eyebrow">College football pick’em</span><h1>Bowl Board</h1>'+
    '<p>Your bowl picks and league standings.</p>'+(state.user?link('/sheets','Open my sheets'):link('/login','Sign in to play'))+
    '</div><aside class="next-game"><span class="eyebrow">Next kickoff</span>'+next+'</aside></section>'+
    '<div class="grid">'+panel('Bowl schedule',schedule(false))+'<aside>'+board()+
    '<p class="rules">One point per correct winner. Picks lock at kickoff.</p></aside></div>';
}

function render() {
  const user = state.user;
  document.querySelector('#account').innerHTML = user
    ? esc(user.name)+' <button class="quiet" data-action="logout">Sign out</button>' : link('/login','Sign in');
  document.querySelectorAll('nav a').forEach(anchor=>{
    if (anchor.pathname===path) anchor.setAttribute('aria-current','page');
  });
  if (path==='/') main.innerHTML=home();
  else if (!user) main.innerHTML=auth();
  else if (path==='/login') location.replace('/sheets');
  else if (path==='/admin') main.innerHTML=admin();
  else if (path==='/standings') main.innerHTML=heading('Standings')+board();
  else main.innerHTML=sheetsPage();
}

async function mutate(op,body) {
  if (busy) return;
  busy=true;
  try {
    const response=await fetch('/api/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if (!response.ok) throw Error(data.error||'Request failed.');
    if (data.sheet) localStorage.setItem('activeSheet',data.sheet);
    if (op==='logout') {location.assign('/');return}
    if (['login','register'].includes(op)&&path==='/login') {location.replace('/sheets');return}
    await refresh();
    status.textContent=op==='pick'?'Pick saved.':'Saved.';
    setTimeout(()=>{if(status.textContent.endsWith('aved.'))status.textContent=''},2500);
  } catch (error) {
    status.textContent=error.message;
  } finally {
    busy=false;
  }
}

document.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target;
  const data=Object.fromEntries(new FormData(form));
  if(form.dataset.op==='game') data.kickoff=new Date(data.kickoff).getTime();
  mutate(form.dataset.op,data);
});
document.addEventListener('change',event=>{
  if(event.target.id!=='sheet') return;
  localStorage.setItem('activeSheet',event.target.value);
  refresh().catch(error=>status.textContent=error.message);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button) return;
  if(button.dataset.game) mutate('pick',{game:button.dataset.game,side:button.dataset.side,sheet:state.sheet?.id});
  if(button.dataset.action==='auth'){registering=!registering;render()}
  if(button.dataset.action==='logout') mutate('logout',{});
  if(['print','print-blank'].includes(button.dataset.action)){
    document.body.classList.toggle('print-blank',button.dataset.action==='print-blank');
    window.print();
  }
});
window.addEventListener('afterprint',()=>document.body.classList.remove('print-blank'));
document.querySelector('footer').innerHTML+=' · <a href="/admin">Commissioner</a>';
refresh().catch(error=>main.textContent=error.message);
