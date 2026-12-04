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
      const odds=game[side+'_moneyline'];
      const line = spread==='' ? (odds==null?'':' · '+(odds>0?'+':'')+odds) : ' '+(spread>0?'+':'')+spread;
      const disabled = !interactive || locked || !slot.viable.includes(name);
      return '<button class="'+(chosen?'chosen':'secondary')+'" aria-pressed="'+Boolean(chosen)+
        '" data-game="'+esc(game.id)+'" data-side="'+side+'" data-team="'+esc(name)+'" '+(disabled?'disabled':'')+'>'+
        (game[side+'_seed']&&name===slot.actual?'#'+esc(game[side+'_seed'])+' ':'')+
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
    '<small>'+esc(eastern.format(game.kickoff))+(game.location?' · '+esc(game.location):'')+
    (game.watch_on?' · Watch on '+esc(game.watch_on):'')+'</small><div class="choices">'+teams+'</div>'+total+'</article>';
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


function teamCard(side, game={}, bracket=false) {
  const title=side==='away'?'Away':'Home';
  const part=(label,suffix,value='')=>'<label>'+label+'<input name="'+side+suffix+'" maxlength="120" value="'+esc(value)+'"></label>';
  return '<fieldset class="team-fields"><legend data-team-label="'+side+'">'+esc(game[side]||title)+'</legend>'+
    '<label>Team name<input name="'+side+'" maxlength="80" value="'+esc(game[side])+'" '+(bracket?'':'required')+'></label>'+
    '<div class="team-metadata">'+
      part('Rank','Rank',game[side+'_rank'])+
      part('Conference','Conference',game[side+'_conference'])+
      part('Overall','Record',game[side+'_record'])+
      part('In conference','ConferenceRecord',game[side+'_conference_record'])+'</div>'+
    '<label>Fun fact<textarea name="'+side+'Fact" maxlength="400" rows="3">'+esc(game[side+'_fact'])+'</textarea></label></fieldset>';
}
function sectionPicker(selected='Money Line') {
  return '<fieldset class="type-picker"><legend>Game type</legend>'+[
    ['Spreads','Spread'],['Over/Under','Over/Under'],['Money Line','Moneyline']
  ].map(([value,label])=>'<label><input type="radio" name="section" value="'+value+'" '+
    (selected===value?'checked':'')+'>'+label+'</label>').join('')+'</fieldset>';
}
function moneylineFields(game={}) {
  return ['away','home'].map(side=>{
    const value=game[side+'_moneyline'];
    return '<label>'+(side==='away'?'Away':'Home')+' moneyline<input name="'+side+
      'Moneyline" placeholder="'+(side==='away'?'+150':'-175')+'" pattern="[+\\-]?[0-9]+" value="'+
      esc(value>0?'+'+value:value)+'"></label>';
  }).join('');
}
function lineFields(game={}) {
  return '<fieldset class="line-fields" data-line-fields><legend>The line</legend>'+
    '<div class="line-spread"><label>Favorite<select name="favorite"><option value="away" '+
    (game.home_spread>0?'selected':'')+'>Away</option><option value="home" '+
    (game.home_spread<0?'selected':'')+'>Home</option></select></label>'+
    '<label>Spread (points)<input type="number" name="spreadPoints" min="0.5" max="500" step="0.5" value="'+
    esc(game.home_spread==null?'':Math.abs(game.home_spread))+'"></label></div>'+
    '<div class="line-total"><label>Total points line<input type="number" name="total" min="0.5" max="500" step="0.5" value="'+
    esc(game.total_line)+'"></label></div><div class="form-row line-moneyline">'+moneylineFields(game)+'</div></fieldset>';
}
function gameId(game) {
  return '<input type="hidden" name="game" value="'+esc(game.id)+'">';
}
function draftForm(game={}, bracket=false) {
  const category=bracket?'College Football Playoffs':game.section||'Money Line';
  const feederOptions=state.games.filter(entry=>entry.section==='College Football Playoffs'&&!entry.championship)
    .map(entry=>'<option value="'+esc(entry.id)+'">'+esc(entry.bowl)+'</option>').join('');
  const feeders=bracket?'<div class="form-row">'+['away','home'].map(side=>
    '<label>'+side+' slot from earlier playoff game<select name="'+side+'Source"><option value="">Fixed team</option>'+
    feederOptions+'</select></label>').join('')+'</div>'+
    '<label class="check-label"><input type="checkbox" name="championship"> CFP championship and score tiebreaker</label>':'';
  const header='<div class="draft-header"><strong class="draft-number">Game</strong>'+
    (bracket?'<span>Bracket</span>':sectionPicker(category))+
    '<button type="button" class="secondary" data-action="duplicate-this">Duplicate</button>'+
    '<button type="button" class="secondary" data-action="remove-draft">Remove</button></div>';
  const basics='<div class="form-row"><label>Bowl name<input name="bowl" maxlength="80" value="'+esc(game.bowl)+'" required></label>'+
    '<label>Location<input name="location" maxlength="120" value="'+esc(game.location)+'"></label></div>'+
    '<div class="form-row"><label>Date<input type="date" name="gameDate" required></label>'+
    '<label>Kickoff<input type="time" name="gameTime" required></label>'+
    '<label>Time zone<select name="timeZone"><option value="America/New_York">Eastern (ET)</option>'+
    '<option value="America/Chicago">Central (CT)</option><option value="America/Denver">Mountain (MT)</option>'+
    '<option value="America/Los_Angeles">Pacific (PT)</option></select></label></div>'+
    '<label>Where to watch<input name="watchOn" maxlength="120" value="'+esc(game.watch_on)+'"></label>';
  return '<form data-op="game" class="draft-form">'+header+'<div class="draft-body">'+basics+
    (bracket?'':lineFields(game))+feeders+
    '<div class="team-fields-grid">'+teamCard('away',game,bracket)+teamCard('home',game,bracket)+'</div></div></form>';
}
function editFields(game) {
  const section='<label>Section<input name="section" value="'+esc(game.section)+'" required></label>';
  const line='<label>Over/Under line<input name="total" type="number" step="0.5" value="'+esc(game.total_line)+'"></label>'+
    '<label>Signed home-team spread<input name="spread" type="number" step="0.5" value="'+esc(game.home_spread)+'"></label>';
  const details='<label>Location<input name="location" value="'+esc(game.location)+'"></label>'+
    '<label>Where to watch<input name="watchOn" value="'+esc(game.watch_on)+'"></label>';
  const team=['away','home'].map(side=>['Rank','Conference','Record','ConferenceRecord'].map(part=>{
    const key=side+'_'+part.replace(/[A-Z]/g,c=>'_'+c.toLowerCase()).replace(/^_/,'');
    return '<label>'+esc(game[side])+' '+part+'<input name="'+side+part+'" value="'+esc(game[key])+'"></label>';
  }).join('')+'<label>'+esc(game[side])+' fun fact<textarea name="'+side+'Fact">'+esc(game[side+'_fact'])+'</textarea></label>').join('');
  return section+line+moneylineFields(game)+details+'<div class="team-fields-grid">'+team+'</div>';
}
function admin() {
  const bracket=path==='/admin/bracket';
  const title=heading(bracket?'Create bracket':'Schedule bowl games');
  if(!state.user.admin)return title+panel('Admin access',
    form('claim',field('Commissioner setup key','key','password'),'Enable admin access'));
  const tabs='<nav class="commissioner-tabs" aria-label="Commissioner sections">'+
    '<a href="/admin" '+(!bracket?'aria-current="page"':'')+'><strong>Bowl games</strong><span>Schedule matchups and set lines</span></a>'+
    '<a href="/admin/bracket" '+(bracket?'aria-current="page"':'')+'><strong>Playoff bracket</strong><span>Set up rounds and advancement</span></a></nav>';
  const search='<div class="import-panel"><label>Find college football games by date<input id="import-date" type="date"></label>'+
    '<button type="button" class="secondary" data-action="search-games">Find games</button>'+
    '<div id="import-results" aria-live="polite"></div></div>';
  const seasonImport='<div class="import-panel gap"><label>CFBD season<input id="cfbd-year" type="number" min="2000" max="2099" value="'+
    (new Date().getFullYear()-(new Date().getMonth()<2?1:0))+'"></label><div class="tools">'+
    (bracket?'<button type="button" data-action="preview-cfp">Preview CFBD bracket</button>'+
      '<button type="button" class="secondary" data-action="sample-cfp">Preview 2025 example</button>':
      '<button type="button" data-action="find-cfbd">Find CFBD bowl games</button>')+
    '</div><div id="cfbd-results" aria-live="polite"></div></div>';
  const entry='<div id="game-drafts">'+draftForm({},bracket)+'</div>'+
    '<div class="tools gap"><button type="button" class="secondary" data-action="add-draft">Add another game</button>'+
    '<button type="button" class="secondary" data-action="duplicate-draft">Duplicate last game</button>'+
    '<button type="button" data-action="save-drafts">Save games</button></div>';
  const games=state.games.filter(game=>(game.section==='College Football Playoffs')===bracket);
  const edits=games.map(game=>'<details><summary>'+esc(game.bowl)+'</summary>'+
    form('game-details',gameId(game)+editFields(game),'Save details')+'</details>').join('');
  const results=games.filter(game=>game.kickoff<=Date.now()).map(game=>{
    const slots=state.slots[game.id];
    if(!slots.away.actual||!slots.home.actual)return '<p class="gap">'+esc(game.bowl)+' awaits earlier playoff results.</p>';
    const scores=['away','home'].map(side=>field(esc(slots[side].actual)+' final score',side,'number',
      'min="0" max="500" step="1" value="'+esc(game[side+'_score'])+'"')).join('');
    return '<div class="gap"><h3>'+esc(game.bowl)+'</h3>'+form('result',gameId(game)+scores+
      '<button type="button" class="secondary" data-final-game="'+esc(game.id)+'">Find CFBD final</button>','Save final score')+'</div>';
  }).join('');
  return '<div class="commissioner-heading">'+heading('Commissioner')+tabs+'</div>'+
    panel(bracket?'Create playoff matchup':'Schedule bowl games', (bracket?'':search)+seasonImport+entry)+
    panel('Matchup details',edits||'Add a game to edit its details.')+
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

function desiredOutcome(game) {
  const pick=state.picks.find(entry=>entry.game===game.id);
  const total=state.totals.find(entry=>entry.game===game.id);
  const wishes=[];
  if(pick){
    const slot=state.slots[game.id][pick.side];
    const team=pick.team||slot.actual||game[pick.side]||'your team';
    if(game.home_spread!==null){
      const line=pick.side==='home'?game.home_spread:-game.home_spread;
      wishes.push(line<0?'You want '+team+' to win by at least '+Math.floor(-line+1)+' points.':
        'You want '+team+' to lose by fewer than '+Math.ceil(line)+' points or win.');
    }else wishes.push('You want '+team+' to win.');
  }
  if(total) wishes.push('You want the combined score to be '+total.side+' '+game.total_line+'.');
  return wishes.length?wishes.map(esc).join(' '):'No pick on this sheet yet.';
}

function upcomingPage() {
  const games=state.games.filter(game=>!game.winner).sort((a,b)=>a.kickoff-b.kickoff);
  const select=state.sheet?'<label class="upcoming-sheet">Show picks for<select id="sheet">'+state.sheets.map(sheet=>
    '<option value="'+esc(sheet.id)+'" '+(sheet.id===state.sheet.id?'selected':'')+'>'+esc(sheet.name)+'</option>').join('')+'</select></label>':'';
  const cards=games.map(game=>{
    const slots=state.slots[game.id];
    const title=(slots.away.actual||game.away||'TBD')+' vs '+(slots.home.actual||game.home||'TBD');
    const status=game.kickoff<=Date.now()?'Underway · awaiting final score':'Upcoming';
    const meta=[eastern.format(game.kickoff),game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean);
    return '<article class="panel upcoming-card"><div class="row"><h2>'+esc(game.bowl)+'</h2><span class="tag">'+status+
      '</span></div><h3>'+esc(title)+'</h3><p class="muted">'+meta.map(esc).join(' · ')+'</p>'+
      (state.user?'<p class="wish">'+desiredOutcome(game)+'</p>':'')+'</article>';
  }).join('');
  return heading('Upcoming games')+select+(cards||panel('No games pending','Games appear here when the commissioner adds them.'));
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
  else if (!user && path!=='/upcoming') main.innerHTML=auth();
  else if (path==='/login') location.replace('/sheets');
  else if (path==='/admin'||path==='/admin/bracket') main.innerHTML=admin();
  else if (path==='/upcoming') main.innerHTML=upcomingPage();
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
  if(form.dataset.op==='game'){saveDrafts();return}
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
  if(event.target.id==='sheet'){
    localStorage.setItem('activeSheet',event.target.value);
    refresh().catch(error=>status.textContent=error.message);
  }
  if(event.target.name==='section')syncDraft(event.target.form);
});
document.addEventListener('input',event=>{
  if(event.target.name==='away'||event.target.name==='home')syncTeamNames(event.target.form);
});
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button) return;
  if(button.dataset.game) mutate('pick',{game:button.dataset.game,side:button.dataset.side,team:button.dataset.team,
    kind:button.dataset.kind,sheet:state.sheet?.id});
  if(button.dataset.action==='auth'){registering=!registering;render()}
  if(button.dataset.action==='logout') mutate('logout',{});
  if(button.dataset.action==='search-games') searchGames();
  if(button.dataset.importIndex!==undefined) populateGame(Number(button.dataset.importIndex));
  if(['preview-cfp','sample-cfp','find-cfbd'].includes(button.dataset.action))showCfbd(button.dataset.action);
  if(button.dataset.action==='save-cfp'&&cfpPreview)mutate('cfbd/bracket',cfpPreview);
  if(button.dataset.cfbdIndex!==undefined)selectCfbdGame(Number(button.dataset.cfbdIndex));
  if(button.dataset.action==='apply-cfbd-lines')applyCfbdLines(button);
  if(button.dataset.finalGame)prefillFinal(button);
  if(button.dataset.action==='add-draft') addDraft(false);
  if(button.dataset.action==='duplicate-draft') addDraft(true);
  if(button.dataset.action==='duplicate-this') addDraft(true,button.closest('form'));
  if(button.dataset.action==='save-drafts') saveDrafts();
  if(button.dataset.action==='remove-draft'){
    const drafts=document.querySelectorAll('#game-drafts form');
    if(drafts.length>1)button.closest('form').remove();
    else{
      const form=button.closest('form');
      form.reset();
      syncDraft(form);
    }
    numberDrafts();
  }
  if(['print','print-blank'].includes(button.dataset.action)){
    document.body.classList.toggle('print-blank',button.dataset.action==='print-blank');
    window.print();
  }
});
function syncTeamNames(form){
  for(const [side,fallback] of [['away','Away'],['home','Home']]){
    const name=form.elements.namedItem(side)?.value.trim()||fallback;
    const heading=form.querySelector('[data-team-label="'+side+'"]');
    const option=form.querySelector('select[name="favorite"] option[value="'+side+'"]');
    for(const element of [heading,option]){
      if(element&&element.textContent!==name)element.textContent=name;
    }
  }
}
function syncDraft(form){
  syncTeamNames(form);
  const kind=form.querySelector('input[name="section"]:checked')?.value;
  const spread=form.querySelector('.line-spread');
  const total=form.querySelector('.line-total');
  const moneyline=form.querySelector('.line-moneyline');
  if(moneyline){
    moneyline.hidden=kind!=='Money Line';
    moneyline.querySelectorAll('input').forEach(input=>input.disabled=moneyline.hidden);
  }
  for(const [fields,active] of [[spread,kind==='Spreads'],[total,kind==='Over/Under']]){
    if(!fields)continue;
    fields.hidden=!active;
    for(const input of fields.querySelectorAll('input, select')){
      input.disabled=!active;
      input.required=active;
    }
  }
}
function addDraft(copy,sourceForm){
  const container=document.querySelector('#game-drafts');
  const source=sourceForm||container.lastElementChild;
  const clone=source.cloneNode(true);
  if(copy){
    [...source.elements].forEach((field,index)=>{
      const target=clone.elements[index];
      if(field.type==='radio'||field.type==='checkbox')target.checked=field.checked;
      else target.value=field.value;
    });
  }else clone.reset();
  clone.querySelector('[data-cfbd-providers]')?.remove();
  source.after(clone);
  syncDraft(clone);
  numberDrafts();
  clone.scrollIntoView({behavior:'smooth'});
}
function numberDrafts(){
  document.querySelectorAll('#game-drafts .draft-number').forEach((label,index)=>label.textContent='Game '+(index+1));
}
function kickoffTimestamp(data){
  const wall=Date.parse(data.gameDate+'T'+data.gameTime+':00Z');
  if(!Number.isFinite(wall))return NaN;
  let instant=wall;
  for(let pass=0;pass<2;pass++){
    const parts=new Intl.DateTimeFormat('en-US',{timeZone:data.timeZone,timeZoneName:'shortOffset'})
      .formatToParts(instant);
    const offset=parts.find(part=>part.type==='timeZoneName')?.value.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
    if(!offset)return NaN;
    const minutes=(Number(offset[2])*60+Number(offset[3]||0))*(offset[1]==='+'?1:-1);
    instant=wall-minutes*60000;
  }
  return instant;
}
async function saveDrafts(){
  if(busy)return;
  const forms=[...document.querySelectorAll('#game-drafts form')];
  for(const [index,form] of forms.entries()){
    syncDraft(form);
    const invalid=form.querySelector(':invalid');
    if(!invalid)continue;
    const label=invalid.labels?.[0]?.textContent.trim()||'this field';
    status.textContent='Game '+(index+1)+' · '+label+' · '+invalid.validationMessage;
    invalid.reportValidity();
    return;
  }
  busy=true;
  status.textContent='Saving games…';
  let completed=0;
  try{
    for(const form of forms){
      const data=Object.fromEntries(new FormData(form));
      data.kickoff=kickoffTimestamp(data);
      data.championship=data.championship==='on';
      if(path==='/admin/bracket')data.section='College Football Playoffs';
      data.total=data.section==='Over/Under'?Number(data.total):null;
      data.spread=data.section==='Spreads'?(data.favorite==='home'?-1:1)*Number(data.spreadPoints):null;
      const response=await fetch('/api/game',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      const result=await response.json();
      if(!response.ok)throw Error('Game '+(completed+1)+': '+(result.error||'Could not save.'));
      completed++;
    }
    await refresh();
    numberDrafts();
    status.textContent=completed+' game'+(completed===1?'':'s')+' saved.';
  }catch(error){
    for(let i=0;i<completed;i++)forms[i].remove();
    numberDrafts();
    status.textContent=(completed?completed+' saved. ':'')+error.message;
  }finally{busy=false}
}
let importGames=[];
let cfbdGames=[],cfpPreview=null,importRevision=0,linesRevision=0;
const draftLines=new WeakMap();
async function cfbdRequest(path){
  const response=await fetch('/api/cfbd/'+path);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'CFBD request failed.');
  return data;
}
async function showCfbd(action){
  const revision=++importRevision;
  const output=document.querySelector('#cfbd-results');
  const sample=action==='sample-cfp';
  const year=sample?'2025':document.querySelector('#cfbd-year').value;
  cfpPreview=null;
  output.textContent='Loading…';
  try{
    if(action==='find-cfbd'){
      const data=await cfbdRequest('games?year='+encodeURIComponent(year));
      if(revision!==importRevision)return;
      cfbdGames=data.games;
      output.innerHTML=cfbdGames.map((game,index)=>'<div class="import-row"><span>'+esc(game.bowl)+
        ' · '+esc(game.kickoff?eastern.format(game.kickoff):'Kickoff TBD')+'</span><button type="button" data-cfbd-index="'+
        index+'">Use in form</button></div>').join('')||'No bowl games were returned for that season.';
      return;
    }
    const data=await cfbdRequest('bracket?year='+encodeURIComponent(year)+(sample?'&sample=1':''));
    if(revision!==importRevision)return;
    const byId=new Map(data.games.map(game=>[game.id,game.slots.every(slot=>slot.school&&!slot.source)?
      game.slots.map(slot=>slot.school).join(' vs '):game.bowl]));
    const rounds=new Map();
    for(const game of data.games){
      if(!rounds.has(game.round))rounds.set(game.round,[]);
      const label=slot=>slot.source?'Winner of '+(byId.get(slot.source)||slot.source):
        (slot.seed?'#'+slot.seed+' ':'')+(slot.school||'TBD');
      rounds.get(game.round).push('<li><strong>'+esc(game.bowl)+'</strong> · '+game.slots.map(slot=>esc(label(slot))).join(' vs ')+
        (game.kickoff?' · '+esc(eastern.format(game.kickoff)):'')+'</li>');
    }
    cfpPreview=data.canSave?{year,revision:data.revision}:null;
    output.innerHTML=(data.sample?'<p>2025 example · historical preview only</p>':'')+
      [...rounds].map(([round,games])=>'<h3 class="gap">'+esc(round)+'</h3><ul>'+games.join('')+'</ul>').join('')+
      (!rounds.size?'<p>No bracket was returned for that season.</p>':'')+
      (cfpPreview?'<button type="button" data-action="save-cfp">Add bracket to schedule</button>':
      rounds.size&&!data.sample?'<p>Preview only. Saving requires a complete bracket with future kickoffs.</p>':'');
  }catch(error){if(revision===importRevision)output.textContent=error.message}
}
async function selectCfbdGame(index){
  const game=cfbdGames[index];
  if(!game)return;
  const output=document.querySelector('#cfbd-results');
  const draft=fillGame(game);
  const revision=linesRevision;
  output.textContent='Game filled. Looking up available lines…';
  try{
    const cfbdLines=(await cfbdRequest('lines?id='+encodeURIComponent(game.id))).lines;
    if(revision!==linesRevision||!draft.isConnected)return;
    if(!cfbdLines.length){output.textContent='Game filled. No lines available.';return}
    draft.querySelector('[data-cfbd-providers]')?.remove();
    draftLines.set(draft,cfbdLines);
    const container=document.createElement('div');
    container.className='import-panel';
    container.dataset.cfbdProviders='';
    container.innerHTML='<label>CFBD line provider<select name="cfbdProvider">'+cfbdLines.map((line,index)=>
      '<option value="'+index+'">'+esc(line.provider)+' · '+esc([line.formattedSpread,line.overUnder!=null?'total '+line.overUnder:''].filter(Boolean).join(' · '))+
      '</option>').join('')+'</select></label><button type="button" data-action="apply-cfbd-lines">Use provider lines</button>';
    draft.querySelector('.draft-body').prepend(container);
    output.textContent='Game filled. Choose a line provider in the draft.';
  }catch(error){if(revision===linesRevision)output.textContent='Game filled. '+error.message}
}
function applyCfbdLines(event){
  const draft=event?.closest('form');
  if(!draft)return;
  const lines=draftLines.get(draft)?.[Number(draft.elements.namedItem('cfbdProvider').value)];
  if(!lines)return;
  if(lines.spread!=null){
    draft.elements.namedItem('spreadPoints').value=Math.abs(lines.spread);
    draft.elements.namedItem('favorite').value=lines.spread<=0?'home':'away';
  }
  for(const [field,key] of [['total','overUnder'],['awayMoneyline','awayMoneyline'],['homeMoneyline','homeMoneyline']]){
    if(lines[key]!=null)draft.elements.namedItem(field).value=lines[key]>0&&key.endsWith('Moneyline')?'+'+lines[key]:lines[key];
  }
  status.textContent='Lines filled. Review the values before saving.';
}
async function prefillFinal(button){
  const form=button.closest('form');
  button.disabled=true;
  try{
    const data=await cfbdRequest('final?game='+encodeURIComponent(button.dataset.finalGame));
    form.elements.namedItem('away').value=data.away;
    form.elements.namedItem('home').value=data.home;
    status.textContent='CFBD final filled. Review and save the score.';
  }catch(error){status.textContent=error.message}
  finally{button.disabled=false}
}
async function searchGames(){
  const day=document.querySelector('#import-date').value;
  const results=document.querySelector('#import-results');
  results.textContent='Searching college football games…';
  try{
    const response=await fetch('/api/import-games?date='+encodeURIComponent(day));
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Search failed.');
    importGames=data.games;
    results.innerHTML=importGames.length?importGames.map((game,index)=>
      '<div class="import-row"><span>'+esc(game.bowl||game.away+' vs '+game.home)+' · '+
      esc(eastern.format(game.kickoff))+'</span><button type="button" data-import-index="'+index+
      '">Use in form</button></div>').join(''):'No games found for this date.';
    if(data.recordsNotice)results.insertAdjacentHTML('afterbegin','<p>'+esc(data.recordsNotice)+'</p>');
  }catch(error){results.textContent=error.message}
}
function populateGame(index){
  const game=importGames[index];
  if(game)fillGame(game);
}
function fillGame(game){
  linesRevision++;
  const form=document.querySelector('form[data-op="game"]');
  form.querySelector('[data-cfbd-providers]')?.remove();
  for(const [field,value] of Object.entries(game)){
    if(field==='kickoff')continue;
    const input=form.elements.namedItem(field);
    if(input){input.value=value??'';input.dispatchEvent(new Event('input',{bubbles:true}));}
  }
  const pieces=game.kickoff?new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(game.kickoff)):[];
  const part=type=>pieces.find(piece=>piece.type===type)?.value;
  form.elements.namedItem('gameDate').value=part('year')+'-'+part('month')+'-'+part('day');
  form.elements.namedItem('gameTime').value=part('hour')+':'+part('minute');
  form.elements.namedItem('timeZone').value='America/New_York';
  form.scrollIntoView({behavior:'smooth'});
  return form;
}
if(path==='/admin'||path==='/admin/bracket'){
  const observer=new MutationObserver(()=>document.querySelectorAll('#game-drafts form').forEach(syncDraft));
  observer.observe(main,{childList:true,subtree:true});
}
window.addEventListener('afterprint',()=>document.body.classList.remove('print-blank'));
document.querySelector('footer').innerHTML+=' · <a href="/admin">Commissioner</a>';
refresh().catch(error=>main.textContent=error.message);
