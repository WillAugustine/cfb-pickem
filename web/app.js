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
  const pick = interactive ? state.picks.find(entry => entry.game === game.id) : null;
  const locked = game.kickoff <= Date.now() || game.winner;
  const teams = ['away','home'].map(side => {
    const slot = state.slots[game.id][side];
    const source = state.games.find(entry=>entry.id===game[side+'_source']);
    const projected = source && state.picks.find(entry=>entry.game===source.id);
    const names = slot.actual ? [slot.actual] : [...slot.viable];
    if (pick?.team && slot.teams.includes(pick.team) && !names.includes(pick.team)) names.push(pick.team);
    const fact = game[side+'_fact'];
    const spread = game.home_spread===null ? '' : (side==='home'?game.home_spread:-game.home_spread);
    const teams = names.map(name=>{
      const chosen = pick?.team ? pick.team===name : pick?.side===side;
      const line = spread==='' ? '' : ' '+(spread>0?'+':'')+spread;
      const disabled = !interactive || locked || !slot.viable.includes(name);
      return '<button class="'+(chosen?'chosen':'secondary')+'" aria-pressed="'+Boolean(chosen)+
        '" data-game="'+esc(game.id)+'" data-side="'+side+'" data-team="'+esc(name)+'" '+(disabled?'disabled':'')+'>'+
        esc(name)+line+(game[side+'_score']!==null && name===slot.actual?' · '+game[side+'_score']:'')+'</button>';
    }).join('');
    return '<div class="team">'+(source?'<small>Winner of '+esc(source.bowl)+
      (projected?.team?' · Your pick: '+esc(projected.team):'')+'</small>':'')+teams+
      (fact?'<small class="team-fact">'+esc(fact)+'</small>':'')+'</div>';
  }).join('');
  const totalPick=interactive?state.totals.find(entry=>entry.game===game.id):null;
  const total=game.total_line===null?'':'<div class="gap"><strong>Total '+game.total_line+'</strong><div class="choices">'+
    ['over','under'].map(side=>'<button class="'+(totalPick?.side===side?'chosen':'secondary')+'" aria-pressed="'+
      (totalPick?.side===side)+'" data-game="'+esc(game.id)+'" data-kind="total" data-side="'+side+'" '+
      (!interactive||locked?'disabled':'')+'>'+(side==='over'?'Over':'Under')+'</button>').join('')+'</div></div>';
  return '<article class="game"><div class="row"><h4>'+esc(game.bowl)+'</h4>'+
    '<span class="tag noprint">'+(game.winner?'Final':locked?'Locked':'Open')+'</span></div>'+
    '<small>'+esc(eastern.format(game.kickoff))+'</small><div class="choices">'+teams+'</div>'+total+'</article>';
}

function schedule(interactive) {
  if (!state.games.length) return '<p class="muted">No bowl games scheduled yet.</p>';
  const grouped = new Map(sections.map(name => [name, []]));
  for (const game of state.games) {
    if (!grouped.has(game.section)) grouped.set(game.section, []);
    grouped.get(game.section).push(game);
  }
  return [...grouped].filter(([,games]) => games.length).map(([name,games]) =>
    '<section class="matchup-section"><h3>'+esc(name)+'</h3><p class="muted">'+(
      name==='Over/Under'?'Pick the winner for 2 points and the total for 1 point.':
      name==='Spreads'?'Pick the team to cover for 2 points.':
      name==='College Football Playoffs'?'Pick the team that advances for 2 points per game.':
      'Pick the outright winner for 2 points.')+'</p>'+
    games.map(game => matchup(game, interactive)).join('')+'</section>').join('');
}

function board() {
  const rows = state.ranks.map(entry => {
    return '<tr><td>'+entry.rank+'</td><td>'+esc(entry.name)+'<small class="team-fact">'+esc(entry.owner)+
      '</small></td><td class="digits">'+entry.points+'</td><td class="digits">'+entry.remaining+'</td></tr>';
  }).join('');
  const content = rows
    ? '<table><thead><tr><th scope="col">Rank</th><th scope="col">Sheet</th><th scope="col">Pts</th>'+
      '<th scope="col">Possible points remaining</th></tr></thead><tbody>'+rows+'</tbody></table>'+
      '<small>Remaining points count saved picks that can still earn points. Ties use the combined error on the championship score guess.</small>'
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
  const lines = '<label>Over/Under line<input type="number" step="0.5" min="0.5" max="500" name="total" value="'+
    esc(game.total_line)+'"></label><label>Home-team spread (negative when favored)<input type="number" step="0.5" min="-500" max="500" name="spread" value="'+
    esc(game.home_spread)+'"></label>';
  return section+lines+facts.join('');
}

function gameId(game) {
  return '<input type="hidden" name="game" value="'+esc(game.id)+'">';
}

function admin() {
  const title = heading('Commissioner');
  if (!state.user.admin) return title+panel('Admin access',
    form('claim',field('Commissioner setup key','key','password'),'Enable admin access'));
  const sectionList = '<datalist id="sheet-sections">'+sections.map(name=>'<option value="'+esc(name)+'"></option>').join('')+'</datalist>';
  const feederOptions=state.games.filter(game=>game.section==='College Football Playoffs'&&!game.championship)
    .map(game=>'<option value="'+esc(game.id)+'">'+esc(game.bowl)+'</option>').join('');
  const slotField=(side,label)=>'<label>'+label+' <input name="'+side+'" maxlength="80"></label>'+
    '<label>Or '+label.toLowerCase()+' from an earlier playoff game<select name="'+side+'Source"><option value="">Choose a fixed team</option>'+
    feederOptions+'</select></label>';
  const addGame = form('game',field('Bowl name','bowl')+slotField('away','Visiting team')+slotField('home','Home team')+
    field('Kickoff in your local time','kickoff','datetime-local')+detailsFields()+
    '<label class="check-label"><input type="checkbox" name="championship"> CFP championship and score tiebreaker</label>','Add game');
  const edits = state.games.map(game => '<details><summary>'+esc(game.bowl)+'</summary>'+
    form('game-details',gameId(game)+detailsFields(game),'Save details')+'</details>').join('');
  const results = state.games.filter(game=>game.kickoff<=Date.now()).map(game=>{
    const slots=state.slots[game.id];
    if(!slots.away.actual||!slots.home.actual)return '<p class="gap">'+esc(game.bowl)+' awaits earlier playoff results.</p>';
    const scores=['away','home'].map(side=>field(esc(slots[side].actual)+' final score',side,'number',
      'min="0" max="500" step="1" value="'+esc(game[side+'_score'])+'"')).join('');
    return '<div class="gap"><h3>'+esc(game.bowl)+'</h3>'+form('result',gameId(game)+scores,'Save final score')+'</div>';
  }).join('');
  return title+sectionList+panel('Schedule a bowl',addGame)+panel('Matchup details',edits||'Add a game to edit its details.')+
    panel('Record results',results||'Results open at kickoff.');
}

function tiebreaker(sheet) {
  const final = state.games.find(game=>game.championship);
  if (!final) return '';
  const guess = state.guess;
  const print='<p class="printonly saved-score">Winner: '+esc(guess?.winning??'_____')+
    ' &nbsp; Loser: '+esc(guess?.losing??'_____')+'</p><p class="printonly blank-score">Winner: _____ &nbsp; Loser: _____</p>';
  const fields=field('Winning score','winning','number','min="0" max="500" value="'+esc(guess?.winning)+'"')+
    field('Losing score','losing','number','min="0" max="500" value="'+esc(guess?.losing)+'"');
  const control=sheet && final.kickoff>Date.now() && !final.winner
    ? form('tiebreaker',fields,'Save score guess')
    : '<p>'+(guess?'Your guess: '+guess.winning+'–'+guess.losing:'No score guess saved.')+'</p>';
  return panel('Championship tiebreaker','<p>Guess the final score. Closest combined error wins a points tie.</p>'+
    '<div class="noprint">'+control+'</div>'+print);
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
    panel('Game picks','<p class="noprint muted">Each selection is saved to this sheet. Picks lock at kickoff.</p>'+schedule(Boolean(sheet)))+tiebreaker(sheet);
}

function home() {
  const upcoming = state.games.find(game=>game.kickoff>state.now && !game.winner);
  const next = upcoming ? '<h2>'+esc(upcoming.bowl)+'</h2><p>'+esc(state.slots[upcoming.id].away.actual||'TBD')+
    ' vs. '+esc(state.slots[upcoming.id].home.actual||'TBD')+
    '</p><small>'+esc(eastern.format(upcoming.kickoff))+'</small>' : '<h2>Schedule pending</h2>';
  return '<section class="masthead"><div><span class="eyebrow">College football pick’em</span><h1>Bowl Board</h1>'+
    '<p>Your bowl picks and league standings.</p>'+(state.user?link('/sheets','Open my sheets'):link('/login','Sign in to play'))+
    '</div><aside class="next-game"><span class="eyebrow">Next kickoff</span>'+next+'</aside></section>'+
    '<div class="grid">'+panel('Bowl schedule',schedule(false))+'<aside>'+board()+
    '<p class="rules">Team picks are worth 2 points. Total picks are worth 1 point. Picks lock at kickoff.</p></aside></div>';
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
  const op=form.dataset.op;
  if(op==='game'){
    data.kickoff=new Date(data.kickoff).getTime();
    data.championship=data.championship==='on';
  }
  for(const name of ['total','spread','winning','losing']){
    if(name in data)data[name]=data[name]===''?null:Number(data[name]);
  }
  if(op==='result'){
    data.away=data.away===''?null:Number(data.away);
    data.home=data.home===''?null:Number(data.home);
  }
  if(op==='tiebreaker')data.sheet=state.sheet?.id;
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
  if(button.dataset.game) mutate('pick',{game:button.dataset.game,side:button.dataset.side,team:button.dataset.team,
    kind:button.dataset.kind,sheet:state.sheet?.id});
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
