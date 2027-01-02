import {bracketOutlook,leagueOutlook,rivalPickDifferences} from './outlook.js';
const main = document.querySelector('#main');
const status = document.querySelector('#status');
const pickStatus = document.querySelector('#pick-save-status');
const path = location.pathname;
const printRoute=path==='/sheets/print';
const comparisonRoute=path==='/sheets/compare';
const standingsView=path==='/standings'?new URLSearchParams(location.search).get('view'):null;
const standingsGrid=standingsView==='grid';
const standingsStatistics=standingsView==='statistics';
const printParams=printRoute?new URLSearchParams(location.search):null;
const sections = ['Money Line', 'Over/Under', 'Spreads', 'College Football Playoffs'];
const playoffSection=sections[3];
const entryFee=20;
const localDateTime = new Intl.DateTimeFormat('en-US', {
  timeZoneName: 'short',
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
});
const bracketKickoff=new Intl.DateTimeFormat('en-US',{
  weekday:'short',month:'short',day:'numeric',
  hour:'numeric',minute:'2-digit',timeZoneName:'short'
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
let sheetLockTimer;
const pickQueue=[];
let savingPicks=false,pickStatusTimer,pickRefresh;
const sheetsLocked=()=>state.sheetDeadline!=null&&Date.now()>=state.sheetDeadline;

async function loadState(sheetId,signal){
  const response=await fetch('/api/state?sheet='+encodeURIComponent(sheetId)+(printParams?.has('all')?'&print=all':'')+(path==='/upcoming'?'&live=1':''),{signal});
  if(!response.ok)throw Error('Could not load the bowl board. Refresh to retry.');
  return response.json();
}

async function refresh(keepDrafts=false) {
  const id = printParams?.get('sheet') || localStorage.getItem('activeSheet') || '';
  state=await loadState(id);
  if(path==='/admin/participants'&&state.user?.admin){
    const response=await fetch('/api/participants');
    if(!response.ok)throw Error('Could not load participants. Refresh to retry.');
    state.participants=(await response.json()).participants;
  }
  if(comparisonRoute&&state.user)await loadComparison();
  if(standingsGrid&&state.user&&state.standingsReleased){
    const response=await fetch('/api/sheet-comparison?all=1').catch(()=>null);
    if(response?.ok)state.grid=(await response.json()).entries;
  }
  if(standingsStatistics&&state.user&&state.standingsReleased){
    const response=await fetch('/api/statistics').catch(()=>null);
    if(response?.ok)state.statistics=await response.json();
  }
  if((path==='/standings'||comparisonRoute)&&state.sheetDeadline!=null&&!state.standingsReleased){
    clearTimeout(sheetLockTimer);
    const delay=Math.max(25,state.sheetDeadline-state.now+25);
    sheetLockTimer=setTimeout(()=>refresh().catch(error=>status.textContent=error.message),Math.min(delay,2147483647));
  }
  const drafts=keepDrafts?main.querySelector('#game-drafts'):null;
  render();
  if(drafts)main.querySelector('#game-drafts')?.replaceWith(drafts);
}

function sheetTeamParts(game,side,name){
  const rank=String(game[side+'_rank']||'').trim().replace(/^#\s*/,'');
  const conference=game[side+'_conference'];
  const conferenceRecord=game[side+'_conference_record'];
  const conferenceDetails=[conferenceRecord,conference].filter(Boolean).join(conferenceRecord?' in ':'');
  const records=[game[side+'_record'],conferenceDetails].filter(Boolean).join(', ');
  return {title:(rank?'#'+rank+' ':'')+name,records};
}

function sheetTeamLabel(game,side,name){
  const {title,records}=sheetTeamParts(game,side,name);
  return title+(records?' ('+records+')':'');
}

function favoriteSpread(spread,className){
  return spread<0?' <span class="'+className+'">'+esc(spread)+'</span>':'';
}

function pickInstructions(section,paper=false){
  const choose=paper?'Circle':'Pick';
  if(section==='Over/Under')return '<p>Make <strong>both</strong> picks for each game.</p><ol>'+
    '<li>'+choose+' the team you think will win (2 points).</li>'+
    '<li>Add both teams’ final scores together. '+choose+' Over if you expect the total to be higher than the number shown, or Under if you expect it to be lower (1 point). An exact match earns 0 for the total pick.</li></ol>';
  if(section==='Spreads')return '<p>'+choose+' one team per game (2 points). The negative number marks the favorite and sets the winning margin it must beat. '+
    'At <strong>−4.5</strong>, the favorite covers by winning by 5 or more. The other team covers if it wins or loses by 4 or fewer. '+
    'If the favorite wins by exactly a whole-number spread, neither pick scores. For an even matchup, pick the outright winner.</p>';
  if(section===playoffSection)return '<p>Pick the team you think will advance (2 points per correct winner).</p>';
  return '<p>'+choose+' the team you think will win each game (2 points per correct winner). '+
    'Any plus or minus odds shown are for reference. Every correct winner earns the same points.</p>';
}

function finalScoreLabel(game){
  if(!game.winner)return '';
  if(game.away_score==null||game.home_score==null)return 'Final';
  const slots=state.slots[game.id];
  return 'Final · '+(slots.away.actual||game.away)+' '+game.away_score+' – '+
    (slots.home.actual||game.home)+' '+game.home_score;
}

function matchup(game, interactive, showPicks=interactive, sheetView=false) {
  const pick = showPicks ? state.picks.find(entry => entry.game === game.id) : null;
  const locked = sheetsLocked() || game.winner;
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
      const line = spread==='' ? (odds==null?'':' · '+(odds>0?'+':'')+odds) :
        sheetView?favoriteSpread(spread,'sheet-favorite'):' '+(spread>0?'+':'')+spread;
      const disabled = !interactive || locked || !slot.viable.includes(name);
      const seed=game[side+'_seed']&&name===slot.actual?'#'+esc(game[side+'_seed'])+' ':'';
      const score=game[side+'_score']!==null&&name===slot.actual?' · '+game[side+'_score']:'';
      let label=seed+esc(name)+line+score;
      if(sheetView){
        const {title,records}=sheetTeamParts(game,side,name);
        label='<span class="sheet-team-name">'+seed+esc(title)+'</span>'+
          (records?' <span class="sheet-team-record"><span class="sheet-record-paren">(</span>'+esc(records)+
            '<span class="sheet-record-paren">)</span></span>':'')+
          (line||score?'<span class="sheet-team-line">'+line+score+'</span>':'');
      }
      return '<button class="'+(chosen?'chosen':'secondary')+'" aria-pressed="'+Boolean(chosen)+
        '" data-game="'+esc(game.id)+'" data-side="'+side+'" data-team="'+esc(name)+'" '+(disabled?'disabled':'')+'>'+
        label+'</button>';
    }).join('');
    const details=[game[side+'_rank']?'Rank '+game[side+'_rank']:'',game[side+'_record'],
      game[side+'_conference'],game[side+'_conference_record']?game[side+'_conference_record']+' in conference':''].filter(Boolean);
    return '<div class="team team-'+side+'">'+(source?'<small>Winner of '+esc(source.bowl)+
      (projected?.team?' · Your pick: '+esc(projected.team):'')+'</small>':'')+teams+
      (!sheetView&&details.length?'<small class="team-fact">'+details.map(esc).join(' · ')+'</small>':'')+
      (fact?'<small class="team-fact">'+esc(fact)+'</small>':'')+'</div>';
  }).join(sheetView?'<span class="sheet-versus" aria-hidden="true">vs.</span>':'');
  const totalPick=showPicks?state.totals.find(entry=>entry.game===game.id):null;
  const total=game.total_line===null?'':'<div class="'+(sheetView?'sheet-total':'gap')+'"><strong>'+
    (sheetView?game.total_line+' points':'Total '+game.total_line)+'</strong><div class="choices">'+
    (sheetView?['under','over']:['over','under']).map(side=>'<button class="'+(totalPick?.side===side?'chosen':'secondary')+'" aria-pressed="'+
      (totalPick?.side===side)+'" data-game="'+esc(game.id)+'" data-kind="total" data-side="'+side+'" '+
      (!interactive||locked?'disabled':'')+'>'+(side==='over'?'Over':'Under')+'</button>').join('')+'</div></div>';
  if(sheetView){
    const shared=[game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean);
    const missing=state.sheet?[!pick?'Team pick missing':'',game.total_line!=null&&!totalPick?'Total pick missing':''].filter(Boolean):[];
    return '<article class="game sheet-matchup"><div class="sheet-matchup-header"><h4>'+esc(game.bowl)+
      ' <span>('+esc(localDateTime.format(game.kickoff))+')</span></h4>'+
      (shared.length?'<small>'+shared.map(esc).join(' · ')+'</small>':'')+
      (missing.length?'<span class="pick-warning noprint">'+missing.join(' · ')+'</span>':'')+
      (game.winner?'<span class="tag noprint">'+esc(finalScoreLabel(game))+'</span>':'')+'</div>'+
      '<div class="choices sheet-matchup-choices'+(total?' has-total':'')+'">'+
      teams+
      total+'</div></article>';
  }
  return '<article class="game"><div class="row"><h4>'+esc(game.bowl)+'</h4>'+
    '<span class="tag noprint">'+(game.winner?'Final':locked?'Locked':'Open')+'</span></div>'+
    '<small>'+esc(localDateTime.format(game.kickoff))+(game.location?' · '+esc(game.location):'')+
    (game.watch_on?' · Watch on '+esc(game.watch_on):'')+'</small><div class="choices">'+teams+'</div>'+total+'</article>';
}

function schedule(interactive, sheetView=false) {
  const bowlGames=sheetView?state.games.filter(game=>game.section!==playoffSection):state.games;
  if (!bowlGames.length) return '<p class="muted">No bowl games scheduled yet.</p>';
  const grouped = new Map(sections.map(name => [name, []]));
  for (const game of bowlGames) {
    if (!grouped.has(game.section)) grouped.set(game.section, []);
    grouped.get(game.section).push(game);
  }
  return [...grouped].filter(([,games]) => games.length).map(([name,games]) =>
    '<section class="matchup-section'+(sheetView?' sheet-pick-section':'')+'"><div class="matchup-section-heading"><h3>'+esc(name)+'</h3>'+
    (sheetView?pickInstructions(name):'<p class="muted">'+(
      name==='Over/Under'?'Pick the winner for 2 points and the total for 1 point.':
      name==='Spreads'?'Pick the team to cover for 2 points.':
      name==='College Football Playoffs'?'Pick the team that advances for 2 points per game.':
      'Pick the outright winner for 2 points.')+'</p>')+'</div>'+
    games.map(game => matchup(game, interactive, sheetView||interactive, sheetView)).join('')+'</section>').join('');
}

function leagueSummary(){
  const count=state.participants||0;
  return '<p class="pot-summary">Running pot <strong>$'+
    ((state.paidEntries||0)*entryFee).toLocaleString('en-US')+'</strong> · '+count.toLocaleString('en-US')+
    (count===1?' participant':' participants')+'</p>';
}

function standingsReleaseNote(){
  return state.sheetDeadline==null?'Standings and other players’ sheets will be available once all sheets lock. The lock time is still to be announced.':
    'Standings and other players’ sheets will be available when all sheets lock at '+esc(localDateTime.format(state.sheetDeadline))+'.';
}

function board(preview=false) {
  const entries=preview?state.ranks.slice(0,5):state.ranks;
  const select=!preview&&state.user;
  const ownIds=new Set(state.sheets.map(sheet=>sheet.id));
  const rows = entries.map((entry,index) => {
    const neighbors=select&&ownIds.has(entry.id)?entries.slice(Math.max(0,index-2),index+3).filter(other=>other.id!==entry.id):[];
    const nearby=neighbors.length?'<a class="standings-compare-link" href="'+esc(comparisonLink([entry,...neighbors]))+
      '">Compare upcoming picks nearby</a>':'';
    const eligibility=entry.eligible?'Pot rank #'+entry.potRank:entry.forFun?'Just for fun · Ineligible':'Unpaid · Ineligible';
    const against=select&&ownIds.size&&!ownIds.has(entry.id)?
      '<a class="standings-compare-link" href="/sheets/compare?from=standings&amp;against='+encodeURIComponent(entry.id)+'">'+
      'Compare against my sheet</a>':'';
    return '<tr role="row" class="'+(entry.eligible?'':'standing-ineligible')+'">'+
      (select?'<td role="cell" class="standing-select"><label class="standing-checkbox"><input type="checkbox" name="sheet" value="'+
        esc(entry.id)+'" aria-label="Select '+esc(entry.name+' by '+entry.owner)+' for comparison"><span class="standing-mobile-label" aria-hidden="true">Compare</span></label></td>':'')+
      '<td role="cell" class="standing-rank"><span class="standing-mobile-label" aria-hidden="true">Rank</span>'+entry.rank+'</td>'+
      '<td role="cell" class="standing-sheet"><span class="standing-name">'+esc(entry.name)+'</span>'+
      '<small class="standing-status">'+esc(entry.owner)+' · '+eligibility+'</small>'+against+nearby+'</td>'+
      '<td role="cell" class="digits standing-points"><span class="standing-mobile-label" aria-hidden="true">Points</span>'+entry.points+'</td>'+
      '<td role="cell" class="digits standing-remaining"><span class="standing-mobile-label" aria-hidden="true">Points left</span>'+entry.remaining+'</td></tr>';
  }).join('');
  const table='<table role="table" class="'+(preview?'':'standings-table')+'"><thead role="rowgroup"><tr role="row">'+
    (select?'<th scope="col" role="columnheader">Compare</th>':'')+
    '<th scope="col" role="columnheader">Rank</th><th scope="col" role="columnheader">Sheet</th><th scope="col" role="columnheader">Pts</th>'+
    '<th scope="col" role="columnheader">'+(preview?'Pts left':'Possible points remaining')+'</th></tr></thead><tbody role="rowgroup">'+rows+'</tbody></table>';
  let content='<p class="gap">'+(state.user?'Sheets appear after their first saved pick.':'Sign in to see league standings.')+'</p>';
  if(rows)content=preview?table:'<form action="/sheets/compare" method="get" data-compare-form class="standings-compare">'+
    '<input type="hidden" name="from" value="standings"><div class="tools"><button type="submit">Compare selected sheets</button>'+
    '<a class="standings-compare-link" href="/sheets/compare?from=standings">Browse all sheets</a></div>'+
    (select?'<p class="standings-mobile-help">Check two or more sheets below to compare their picks.</p>':'')+
    '<p data-compare-validation role="alert" hidden></p><div class="comparison-scroll" tabindex="0" aria-label="League standings">'+table+'</div></form>'+
    '<small>Remaining points count saved picks that can still earn points. Ties go to the guess closest to the championship game’s combined score.</small>';
  if(!state.standingsReleased)content='<p class="gap">'+standingsReleaseNote()+'</p>';
  else if(select&&!rows)content+='<a class="standings-compare-link" href="/sheets/compare?from=standings">Browse sheets to compare</a>';
  return '<section class="panel scoreboard'+(preview?'':' standings-board')+'"><h2>Scoreboard</h2>'+leagueSummary()+content+
    (preview&&state.user?'<a class="home-standings-link" href="/standings">Full standings</a>':'')+'</section>';
}

function comparisonLink(entries){
  const params=new URLSearchParams({from:'standings',upcoming:'1',differences:'1'});
  for(const entry of entries)params.append('sheet',entry.id);
  return '/sheets/compare?'+params;
}

async function loadComparison(){
  const params=new URLSearchParams(location.search);
  const target=params.get('against');
  const mine=params.get('mine')||(state.sheets.length===1?state.sheets[0].id:null);
  const requested=new URLSearchParams();
  for(const sheet of params.getAll('sheet'))requested.append('sheet',sheet);
  if(target){
    if(mine&&state.sheets.some(sheet=>sheet.id===mine))requested.append('sheet',mine);
    requested.append('sheet',target);
  }
  const response=await fetch('/api/sheet-comparison?'+requested);
  if(!response.ok)throw Error('Could not load sheets to compare. Refresh to try again.');
  state.comparison=await response.json();
}

function winForecast(sheet,result,entries){
  if(!result)return '<p class="muted">This sheet isn’t in the paid pot standings.</p>';
  const {impossible,clinched,tied,estimate,requirements,example,leader,exact,scoreRanges}=result;
  const percent=impossible?'0%':clinched?'100%':estimate<.01?'<1%':estimate>.99?'>99%':Math.round(estimate*100)+'%';
  let detail='';
  if(impossible)detail='<p>'+ (tied?'Can still tie for first.':'This sheet can no longer finish first.')+'</p>';
  else if(clinched)detail='<p>This sheet has clinched the pot.</p>';
  else{
    const needed=Math.max(0,leader-sheet.points);
    if(needed&&!exact)detail+='<p>Needs at least '+needed+' more '+(needed===1?'point':'points')+' to reach the current leader’s score.</p>';
    if(requirements.length){
      detail+='<h4>What needs to happen</h4><ul>'+requirements.map(item=>
        '<li>'+esc(item.label)+'<small>'+esc(item.game)+'</small></li>').join('')+'</ul>';
    }
    if(scoreRanges.length){
      const ranges=[];
      for(const {from,to} of scoreRanges){
        const last=ranges.at(-1);
        if(last&&last.to+1===from)last.to=to;
        else ranges.push({from,to});
      }
      detail+='<p>Championship total needed: '+esc(ranges.map(({from,to})=>from===to?String(from):from+'-'+to).join(' or '))+' points.</p>';
    }
    if(example&&example.path.length&&example.path.length<=6&&requirements.length<example.path.length){
      detail+='<details><summary>One way to win</summary><ul>'+example.path.map(item=>
        '<li>'+esc(item.label)+'<small>'+esc(item.game.bowl)+'</small></li>').join('')+'</ul>'+
        (scoreRanges.length&&example.total.from!=null?'<p>Championship total: '+esc(example.total.from===example.total.to?
          String(example.total.from):example.total.from+'-'+example.total.to)+' points.</p>':'')+'</details>';
    }
  }
  const own=entries.find(entry=>entry.id===sheet.id);
  if(own&&!clinched&&!impossible)detail+=rivalOutlook(own,entries,example);
  return '<div class="win-forecast"><p><strong>'+esc(percent)+'</strong> estimated win chance</p>'+detail+'</div>';
}

function rivalOutlook(own,entries,example){
  const rivals=entries.filter(entry=>entry.id!==own.id&&entry.points>=own.points);
  if(!rivals.length)return '';
  const totalIsPending=state.games.some(game=>game.championship&&(game.away_score==null||game.home_score==null));
  const cards=rivals.map(rival=>{
    const gap=rival.points-own.points;
    const differences=rivalPickDifferences(state.games,state.slots,own,rival,example);
    const swing=differences.reduce((sum,game)=>sum+(game.swing||0),0);
    const guess=totalIsPending&&own.guess!==rival.guess?'<p>Championship total guesses: yours '+esc(own.guess??'unset')+
      ', theirs '+esc(rival.guess??'unset')+'.</p>':'';
    const picks=differences.length?'<ul>'+differences.map(game=>'<li><strong>'+esc(game.game)+'</strong><small>'+
      esc('You: '+game.yours+' · '+rival.name+': '+game.theirs)+'</small>'+
      (game.swing?'<small>'+esc('In one winning scenario: '+(game.swing>0?'+'+game.swing:game.swing)+' pts relative to '+rival.name)+'</small>':'')+'</li>').join('')+'</ul>':
      '<p>No differences in remaining game picks.</p>';
    return '<details><summary>'+esc(rival.name)+(gap?' · '+gap+' ahead':' · Tied on points')+'</summary>'+
      '<p>Outscore this sheet by at least '+(gap+1)+' '+(gap?'points':'point')+' to pass it on points.</p>'+
      (example&&swing>0?'<p>One winning path gains '+swing+' '+(swing===1?'point':'points')+' on this sheet.</p>':'')+
      picks+guess+'<p><a href="'+esc(comparisonLink([own,rival]))+'">Compare picks side by side</a></p></details>';
  }).join('');
  return '<h4>Differences vs. sheets ahead or tied</h4>'+cards;
}

function pickBreakdownRows(markets,sort){
  const percentage=market=>market.correct/market.picks;
  const ordering={
    highest:(a,b)=>percentage(b)-percentage(a),
    lowest:(a,b)=>percentage(a)-percentage(b),
    newest:(a,b)=>b.kickoff-a.kickoff,
    oldest:(a,b)=>a.kickoff-b.kickoff,
    most:(a,b)=>b.picks-a.picks
  };
  return markets.slice().sort((a,b)=>(ordering[sort]||ordering.highest)(a,b)||a.id.localeCompare(b.id)).map(market=>
    '<li>'+statPickResult(market)+'</li>').join('');
}

function statPickResult(market){
  return '<strong>'+esc(market.name)+'</strong><small>'+esc(market.detail)+'</small>'+
    '<span>'+market.correct+' of '+market.picks+' correct · '+Math.round(100*market.correct/market.picks)+'%</span>';
}

function standingsStatisticsPanel(){
  if(!state.standingsReleased)return panel('League statistics','<p>'+standingsReleaseNote()+'</p>');
  const stats=state.statistics;
  if(!stats)return panel('League statistics','<p>Could not load statistics. <a href="/standings?view=statistics">Try again</a>.</p>');
  const {finished,scheduled,sheets,markets,leaders,champions,personal,forecast,biggestLoser}=stats;
  const outlook=leagueOutlook(state.games,forecast);
  const share=(correct,total)=>Math.round(100*correct/total)+'%';
  const correct=markets.reduce((sum,market)=>sum+market.correct,0);
  const graded=markets.reduce((sum,market)=>sum+market.picks,0);
  const consensus=markets.filter(market=>market.picks>1&&market.correct===market.picks);
  const upset=markets.filter(market=>market.kind==='winner'&&market.correct*2<market.picks).at(-1);
  const counts='<div class="stats-summary">'+[
    [finished+' / '+scheduled,'Games final'],[sheets,'Sheets with picks'],[graded?share(correct,graded):'—','Pick accuracy']
  ].map(([value,label])=>'<div><strong>'+esc(value)+'</strong><span>'+label+'</span></div>').join('')+'</div>';
  const card=(name,markup)=>'<section class="panel stats-card"><h2>'+name+'</h2>'+markup+'</section>';
  const highlights='<div class="stats-highlights">'+
    card('Biggest upset',upset?statPickResult(upset):'<p>No outright winner has been picked by fewer than half of the sheets that made a pick.</p>')+
    card('Unanimous picks',consensus.length?'<ul>'+consensus.map(market=>'<li>'+statPickResult(market)+'</li>').join('')+'</ul>':
      '<p>No unanimous correct picks yet.</p>')+
    card('Scoring leaders',leaders.length?'<ul>'+leaders.map(entry=>'<li><strong>'+esc(entry.name)+'</strong><span>'+entry.points+' points</span></li>').join('')+'</ul>':
      '<p>No sheets have scored yet.</p>')+
    card('Biggest loser',biggestLoser?'<p><strong>'+esc(biggestLoser.names.join(', '))+'</strong>'+
      biggestLoser.count+' incorrect '+(biggestLoser.count===1?'pick':'picks')+' this season.</p>':
      '<p>No incorrect picks so far.</p>')+'</div>';
  const championTotal=champions.reduce((sum,entry)=>sum+entry.count,0);
  const championSection=champions.length?card('Championship picks',
    '<ul>'+champions.map(entry=>'<li><strong>'+esc(entry.team)+'</strong><small>'+esc(entry.status)+'</small><span>'+
      entry.count+' of '+championTotal+' · '+share(entry.count,championTotal)+'</span></li>').join('')+'</ul>'):'';
  const personalCards=personal.map(sheet=>{
    const accuracy=sheet.accuracy;
    const comparison=sheet.rank==null?'No saved picks yet.':
      'Rank #'+sheet.rank+' of '+sheets+' · '+(sheet.behind?sheet.behind+' points behind the leader':'At the top on points');
    const accuracyText=accuracy.total?'Accuracy '+accuracy.correct+' of '+accuracy.total+
      ' · '+share(accuracy.correct,accuracy.total)+(graded?' · League '+share(correct,graded):''):'No settled picks yet.';
    const unique=sheet.unique.length?'<h4>Only this sheet got it right</h4><ul>'+sheet.unique.map(pick=>
      '<li><strong>'+esc(pick.choice)+'</strong><small>'+esc(pick.name)+' · '+esc(pick.detail)+'</small></li>').join('')+'</ul>':
      '<p class="muted">This sheet hasn’t been the only one to get a pick right yet.</p>';
    return '<article class="panel stats-card stats-sheet"><h3>'+esc(sheet.name)+'</h3><p>'+esc(comparison)+'</p>'+
      '<p>'+sheet.points+' points · '+sheet.remaining+' points left</p><p>'+esc(accuracyText)+'</p>'+winForecast(sheet,outlook.get(sheet.id),forecast)+unique+'</article>';
  }).join('');
  const personalSection='<section class="stats-personal"><h2>Your statistics</h2>'+
    (personalCards?'<div class="stats-breakdowns">'+personalCards+'</div>':'<p class="muted">You don’t have any pick sheets.</p>')+'</section>';
  const breakdown=card('Pick breakdown',markets.length?'<label>Sort picks <select data-breakdown-sort>'+
    '<option value="highest">Highest correct percentage</option><option value="lowest">Lowest correct percentage</option>'+
    '<option value="newest">Newest games</option><option value="oldest">Oldest games</option>'+
    '<option value="most">Most picks</option></select></label><ul data-breakdown-list>'+pickBreakdownRows(markets,'highest')+'</ul>':
    '<p>Pick results will appear as games go final.</p>');
  return counts+personalSection+highlights+'<div class="stats-breakdowns">'+breakdown+championSection+'</div>'+
    '<p class="muted stats-note">Accuracy uses settled picks and excludes pushes. Win chances estimate an outright pot win after the championship tiebreaker, using possible results and submitted picks without betting odds.</p>';
}

function standingsPage(){
  const views='<nav class="standings-views" aria-label="Standings view">'+
    '<a href="/standings"'+(!standingsGrid&&!standingsStatistics?' aria-current="page"':'')+'>Standings</a>'+
    '<a href="/standings?view=grid"'+(standingsGrid?' aria-current="page"':'')+'>Grid view</a>'+
    '<a href="/standings?view=statistics"'+(standingsStatistics?' aria-current="page"':'')+'>Statistics</a></nav>';
  const title=heading('Standings')+views;
  if(standingsStatistics)return title+standingsStatisticsPanel();
  if(!standingsGrid||!state.standingsReleased)return title+board();
  const ranks=new Map(state.ranks.map(entry=>[entry.id,entry]));
  const grid=state.grid?.slice().sort((a,b)=>(ranks.get(a.id)?.rank??Infinity)-(ranks.get(b.id)?.rank??Infinity));
  return title+(!grid?panel('Picks grid','<p>Could not load the picks grid. <a href="/standings?view=grid">Try again</a>.</p>'):
    !grid.length?panel('Picks grid','<p>No sheets are available to compare yet.</p>'):comparisonTable(grid,ranks));
}

function comparisonTable(entries,ranks=null,params=new URLSearchParams()){
  const grid=ranks!==null;
  if(!state.games.length)return panel('Pick comparison','<p>Pick comparison will be available once games are scheduled.</p>');
  const picks=entries.map(entry=>new Map(entry.picks.map(pick=>[pick.game,pick])));
  const totals=entries.map(entry=>new Map(entry.totals.map(pick=>[pick.game,pick])));
  const outcomes={correct:['✓','Correct'],incorrect:['×','Incorrect'],push:['–','Push'],eliminated:['⊘','Eliminated']};
  const groups=new Map(sections.map(section=>[section,[]]));
  const gameRow=(label,detail,values,result=[],final=false)=>{
    const same=values.every(value=>value===values[0]);
    return '<tr data-comparison-row'+(same?' data-same':'')+(final?' data-final':'')+'><th scope="row">'+esc(label)+
      (detail?'<small>'+esc(detail)+'</small>':'')+'</th>'+values.map((value,index)=>{
        const outcome=grid&&Object.hasOwn(outcomes,result[index])?result[index]:null;
        return '<td'+(outcome?' class="grid-pick-'+outcome+'"':'')+'>'+
          (outcome?'<span class="grid-pick-mark" role="img" aria-label="'+outcomes[outcome][1]+'">'+outcomes[outcome][0]+'</span> ':'')+
          (value!=null?esc(value):'<span class="muted">No pick</span>')+'</td>';
      }).join('')+'</tr>';
  };
  for(const game of state.games){
    if(!groups.has(game.section))groups.set(game.section,[]);
    const slots=state.slots[game.id];
    const matchup=[slots.away.actual,slots.home.actual].filter(Boolean).join(' vs. ');
    const score=grid&&game.away_score!=null&&game.home_score!=null?
      [slots.away.actual+' '+game.away_score,slots.home.actual+' '+game.home_score].join(' – '):matchup;
    const values=picks.map(sheet=>{
      const pick=sheet.get(game.id);
      if(!pick)return null;
      const team=pick.team||slots[pick.side].actual;
      if(!team||game.home_spread==null)return team||null;
      const spread=pick.side==='home'?game.home_spread:-game.home_spread;
      return team+(spread?' '+(spread>0?'+':'−')+Math.abs(spread):' (pick’em)');
    });
    groups.get(game.section).push(gameRow(game.bowl,score,values,picks.map(sheet=>sheet.get(game.id)?.outcome),Boolean(game.winner)));
    if(game.total_line!=null)groups.get(game.section).push(gameRow('Over/Under',game.total_line+' total points',
      totals.map(sheet=>({over:'Over',under:'Under'})[sheet.get(game.id)?.side]||null),
      totals.map(sheet=>sheet.get(game.id)?.outcome),Boolean(game.winner)));
  }
  const championship=state.games.find(game=>game.championship);
  if(championship)groups.get(playoffSection).push(gameRow('Championship tiebreaker','Combined points',
    entries.map(entry=>entry.guess==null?null:String(entry.guess)),[],Boolean(championship.winner)));
  const sectionsWithRows=[...groups].filter(([,rows])=>rows.length);
  const filters=grid?'<label>Section <select data-grid-section><option value="">All sections</option>'+
    sectionsWithRows.map(([label])=>'<option>'+esc(label)+'</option>').join('')+'</select></label>':'';
  const legend=grid?'<p id="grid-scroll-help" class="muted">Scroll across to see all '+entries.length+' sheets.</p>'+
    '<ul class="grid-pick-legend">'+Object.entries(outcomes).map(([outcome,[mark,label]])=>
      '<li class="grid-pick-'+outcome+'">'+mark+' '+label+'</li>').join('')+'<li>Unmarked picks are pending.</li></ul>':'';
  return '<section class="panel comparison-results'+(grid?' standings-grid-panel':'')+'"><div class="row"><h2>'+
    (grid?'Picks grid':'Pick comparison')+'</h2><div class="grid-filters">'+filters+
    '<label class="check-label"><input type="checkbox" data-compare-differences'+(params.has('differences')?' checked':'')+'> Only differences</label>'+
    '<label class="check-label"><input type="checkbox" data-compare-upcoming'+(params.has('upcoming')?' checked':'')+'> Remaining games only</label></div></div>'+legend+
    '<p data-no-differences role="status" hidden>No picks match these filters.</p>'+
    '<div class="comparison-scroll" tabindex="0" role="region" aria-label="Side-by-side pick comparison"'+
    (grid?' aria-describedby="grid-scroll-help"':'')+'><table class="comparison-table"><thead>'+
    '<tr><th scope="col">Game or pick</th>'+entries.map(entry=>{
      const rank=ranks?.get(entry.id);
      return '<th scope="col">'+esc(entry.name)+'<small>'+esc(entry.is_mine?'Your sheet':entry.owner)+'</small>'+
        (rank?'<small>'+rank.points+' pts · '+rank.remaining+' left</small>':'')+'</th>';
    }).join('')+'</tr></thead>'+
    sectionsWithRows.map(([label,rows])=>'<tbody data-pick-section="'+esc(label)+'"><tr class="comparison-section"><th scope="rowgroup" colspan="'+
      (entries.length+1)+'">'+esc(label)+'</th></tr>'+rows.join('')+'</tbody>').join('')+'</table></div></section>';
}

function comparisonPage(){
  const {sheets,entries,released,unavailable}=state.comparison;
  const params=new URLSearchParams(location.search);
  const fromStandings=params.get('from')==='standings';
  const from=(fromStandings?'<input type="hidden" name="from" value="standings">':'')+
    ['upcoming','differences'].filter(name=>params.has(name)).map(name=>'<input type="hidden" name="'+name+'" value="1">').join('');
  const back=fromStandings?'<a href="/standings">Back to standings</a>':'<a href="/sheets">Back to my sheets</a>';
  const against=sheets.find(sheet=>sheet.id===params.get('against')&&!sheet.is_mine);
  const needsOwn=against&&state.sheets.length>1&&!entries.some(entry=>entry.is_mine);
  const select=needsOwn?'<form action="/sheets/compare" method="get" data-compare-form data-against>'+from+
    '<input type="hidden" name="against" value="'+esc(against.id)+'"><label>Choose one of your sheets to compare against '+
    esc(against.name)+'<select name="mine" required><option value="">Select your sheet</option>'+
    sheets.filter(sheet=>sheet.is_mine).map(sheet=>'<option value="'+esc(sheet.id)+'">'+esc(sheet.name)+'</option>').join('')+
    '</select></label><button type="submit">Compare against my sheet</button></form>':
    sheets.length<2?'<p>'+(!released?'You can compare your own sheets before the lock. Create a second sheet to compare now.':'At least two sheets are needed to compare picks.')+'</p>':
    '<form action="/sheets/compare" method="get" data-compare-form>'+from+
    '<fieldset class="comparison-picker"><legend>Choose two or more sheets</legend>'+
    sheets.map(sheet=>'<label class="check-label"><input type="checkbox" name="sheet" value="'+esc(sheet.id)+'" '+
      (entries.some(entry=>entry.id===sheet.id)?'checked':'')+'><span><strong>'+esc(sheet.name)+'</strong><small>'+
      esc(sheet.is_mine?'Your sheet':sheet.owner)+'</small></span></label>').join('')+'</fieldset>'+
    '<p data-compare-validation role="alert" hidden></p><button type="submit">Compare selected sheets</button></form>';
  const comparisons=entries.length>1?comparisonTable(entries,null,params):'';
  const picker=panel('Select sheets',(released?'':'<p>'+standingsReleaseNote()+'</p>')+
    (unavailable?'<p role="status">Some selected sheets are unavailable.</p>':'')+select);
  return back+heading('Compare sheets')+(comparisons&&params.has('upcoming')?
    comparisons+'<details class="gap"><summary>Change selected sheets</summary>'+picker+'</details>':picker+comparisons);
}

function auth() {
  const title = registering ? 'Create account' : 'Sign in';
  const password = registering ? 'autocomplete="new-password"' : 'autocomplete="current-password"';
  const confirmPassword = registering ? field('Confirm password','confirmPassword','password',password) : '';
  const contact=registering?field('Full name','fullName','text','autocomplete="name" maxlength="120"')+
    field('Email address','email','email','autocomplete="email" maxlength="254"')+
    '<p class="muted">Only the commissioner can see your full name and email. They’re used to add you to the mailing list for pool updates. Your email isn’t used for account recovery.</p>':'';
  return heading(title)+'<div class="panel auth">'+form(registering?'register':'login',
    field('Username','name','text','autocomplete="username" maxlength="40"')+
    field('Password','password','password',password)+confirmPassword+contact,title)+'<button class="quiet gap" data-action="auth">'+
    (registering?'Already registered? Sign in':'New player? Create an account')+'</button></div>';
}


function teamCard(side, game={}, bracket=false, readOnly=false) {
  const title=side==='away'?'Away':'Home';
  const part=(label,suffix,value='')=>'<label>'+label+'<input name="'+side+suffix+'" maxlength="120" value="'+esc(value)+'"></label>';
  return '<fieldset class="team-fields"><legend data-team-label="'+side+'">'+esc(game[side]||title)+'</legend>'+
    '<label>Team name<input name="'+side+'" maxlength="80" value="'+esc(game[side])+'" '+(bracket?'':'required')+(readOnly?' readonly':'')+'></label>'+
    '<div class="team-metadata">'+
      part('Rank','Rank',game[side+'_rank'])+
      part('Conference','Conference',game[side+'_conference'])+
      part('Overall','Record',game[side+'_record'])+
      part('In conference','ConferenceRecord',game[side+'_conference_record'])+'</div>'+
    '<label>Fun fact<textarea name="'+side+'Fact" maxlength="400" rows="3">'+esc(game[side+'_fact'])+'</textarea></label></fieldset>';
}
function sectionPicker(selected='Money Line',locked=false) {
  const choices=[['Money Line','Moneyline'],['Over/Under','Over/Under'],['Spreads','Spread']];
  if(!sections.includes(selected))choices.push([selected,selected]);
  return '<fieldset class="type-picker"'+(locked?' disabled':'')+'><legend>Game section</legend>'+choices
    .map(([value,label])=>'<label><input type="radio" name="section" value="'+esc(value)+'" '+
    (selected===value?'checked':'')+'>'+esc(label)+'</label>').join('')+'</fieldset>';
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
    '<label>Spread (points)<input type="number" name="spreadPoints" min="0" max="500" step="0.5" value="'+
    esc(game.home_spread==null?'':Math.abs(game.home_spread))+'"></label></div>'+
    '<div class="line-total"><label>Total points line<input type="number" name="total" min="0.5" max="500" step="0.5" value="'+
    esc(game.total_line)+'"></label></div><div class="form-row line-moneyline">'+moneylineFields(game)+'</div></fieldset>';
}
function gameId(game) {
  return '<input type="hidden" name="game" value="'+esc(game.id)+'">';
}
function easternKickoff(kickoff){
  if(!kickoff)return {date:'',time:''};
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(kickoff);
  const part=type=>parts.find(piece=>piece.type===type).value;
  return {date:part('year')+'-'+part('month')+'-'+part('day'),time:part('hour')+':'+part('minute')};
}
function draftForm(game={}, bracket=false) {
  const editing=Boolean(game.id);
  const scoringLocked=editing&&(!state.gameEdits?.[game.id]||sheetsLocked());
  const kickoffLocked=scoringLocked||(editing&&sheetsLocked());
  const category=bracket?playoffSection:game.section||sections[0];
  const feederGames=state.games.filter(entry=>entry.section===playoffSection&&!entry.championship);
  const feeders=bracket?'<div class="form-row">'+['away','home'].map(side=>
    '<label>'+side+' slot from earlier playoff game<select name="'+side+'Source" '+(editing?'disabled':'')+
    '><option value="">Fixed team</option>'+feederGames.filter(entry=>entry.id!==game.id)
      .map(entry=>'<option value="'+esc(entry.id)+'" '+(game[side+'_source']===entry.id?'selected':'')+'>'+esc(entry.bowl)+'</option>').join('')+
    '</select></label>').join('')+'</div>'+
    '<label class="check-label"><input type="checkbox" name="championship" '+(game.championship?'checked ':'')+
    (editing?'disabled':'')+'> CFP championship and score tiebreaker</label>':'';
  const header='<div class="draft-header"><strong class="draft-number">'+(editing?'Game section':'Game')+'</strong>'+
    (bracket?'<span>Bracket</span>':sectionPicker(category,scoringLocked))+
    (editing?'':'<button type="button" class="secondary" data-action="duplicate-this">Duplicate</button>'+
      '<button type="button" class="secondary" data-action="remove-draft">Remove</button>')+'</div>';
  const kickoff=easternKickoff(game.kickoff);
  const basics='<div class="form-row"><label>Bowl name<input name="bowl" maxlength="80" value="'+esc(game.bowl)+'" required></label>'+
    '<label>Location<input name="location" maxlength="120" value="'+esc(game.location)+'"></label></div>'+
    '<div class="form-row"><label>Date<input type="date" name="gameDate" value="'+kickoff.date+'" '+(kickoffLocked?'readonly':'required')+'></label>'+
    '<label>Kickoff<input type="time" name="gameTime" value="'+kickoff.time+'" '+(kickoffLocked?'readonly':'required')+'></label>'+
    '<label>Time zone<select name="timeZone" '+(kickoffLocked?'disabled':'')+'><option value="America/New_York">Eastern (ET)</option>'+
    '<option value="America/Chicago">Central (CT)</option><option value="America/Denver">Mountain (MT)</option>'+
    '<option value="America/Los_Angeles">Pacific (PT)</option></select></label></div>'+
    '<label>Where to watch<input name="watchOn" maxlength="120" value="'+esc(game.watch_on)+'"></label>';
  const lineLocked=editing&&(bracket||sheetsLocked()||game.kickoff<=Date.now()||game.winner);
  const lockNote=!bracket&&scoringLocked?'<p class="muted">'+(lineLocked?
    'Scoring lines, teams, and kickoff are locked.':'The section, teams, and kickoff are fixed once a pick is saved.')+'</p>':'';
  const correctionNote=editing&&!lineLocked&&(category===sections[1]||category===sections[2])?
    '<p class="muted">Changing the scoring line clears any affected picks for this game. Players can pick again until sheets lock.</p>':'';
  const odds=editing&&!bracket?
    '<div class="import-panel"><button type="button" class="secondary" data-action="fetch-game-odds">Fetch latest CFBD odds</button>'+
    '<div data-odds-options></div><p data-odds-status role="status"></p></div>':'';
  return '<form data-op="'+(editing?'game-details':'game')+'" class="draft-form"'+(scoringLocked?' data-scoring-locked':'')+
    (lineLocked?' data-line-locked':'')+'>'+
    (editing?gameId(game):'')+header+'<div class="draft-body">'+lockNote+basics+
    (bracket?'':lineFields(game))+correctionNote+odds+feeders+
    '<div class="team-fields-grid">'+teamCard('away',game,bracket,scoringLocked)+teamCard('home',game,bracket,scoringLocked)+'</div>'+
    (editing?'<div class="tools"><button type="submit">Save changes</button></div><p data-edit-status role="alert"></p>':'')+'</div></form>';
}
function rescheduleForm(game){
  const kickoff=easternKickoff(game.kickoff);
  return '<details><summary>Reschedule kickoff</summary><form data-op="reschedule-game">'+gameId(game)+
    '<input type="hidden" name="expectedKickoff" value="'+game.kickoff+'">'+
    '<div class="form-row"><label>New date<input type="date" name="gameDate" value="'+kickoff.date+'" required></label>'+
    '<label>New kickoff<input type="time" name="gameTime" value="'+kickoff.time+'" required></label>'+
    '<label>Time zone<select name="timeZone"><option value="America/New_York">Eastern (ET)</option>'+
    '<option value="America/Chicago">Central (CT)</option><option value="America/Denver">Mountain (MT)</option>'+
    '<option value="America/Los_Angeles">Pacific (PT)</option></select></label></div>'+
    '<button type="submit">Save kickoff</button></form></details>';
}

function lineupGame(game,bracket){
  const slots=state.slots[game.id];
  const teams=['away','home'].map(side=>slots[side].actual||
    (game[side+'_source']?'Winner of '+(state.games.find(entry=>entry.id===game[side+'_source'])?.bowl||'earlier game'):'TBD')).join(' vs. ');
  const line=game.section===sections[2]&&game.home_spread!=null?
    (game.home_spread===0?'Pick’em':(game.home_spread<0?game.home:game.away)+' −'+Math.abs(game.home_spread)):
    game.section===sections[1]&&game.total_line!=null?'Total '+game.total_line:
    game.section===sections[0]?['away','home'].filter(side=>game[side+'_moneyline']!=null)
      .map(side=>game[side]+' '+signedOdds(game[side+'_moneyline'])).join(' · '):'';
  const meta=[line,game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean);
  const status=game.winner?'Final':game.kickoff<=Date.now()?'Awaiting result':'Scheduled';
  return '<article class="lineup-game" id="lineup-'+esc(game.id)+'"><div class="row"><div><h4>'+esc(game.bowl)+'</h4><strong>'+
    esc(teams)+'</strong></div><span class="tag">'+status+'</span></div><p>'+
    esc(localDateTime.format(game.kickoff))+'</p>'+(meta.length?'<small>'+meta.map(esc).join(' · ')+'</small>':'')+
    '<details><summary>Edit game</summary>'+draftForm(game,bracket)+
    '</details>'+(game.winner?'':rescheduleForm(game))+
    '<button type="button" class="secondary remove-lineup" data-remove-game="'+esc(game.id)+'">Remove game</button></article>';
}
function bowlLineup(games){
  const categories=[...sections.slice(0,3),...new Set(games.map(game=>game.section).filter(section=>!sections.includes(section)))];
  return categories.map(section=>{
    const group=games.filter(game=>game.section===section);
    return '<section class="lineup-section"><h3>'+esc(section)+' <span class="tag">'+group.length+' game'+
      (group.length===1?'':'s')+'</span></h3>'+
      (group.length?group.map(game=>lineupGame(game,false)).join(''):'<p class="muted">No games in this section.</p>')+'</section>';
  }).join('');
}
function admin() {
  const bracket=path==='/admin/bracket';
  const participants=path==='/admin/participants';
  const title=heading(bracket?'Create bracket':'Schedule bowl games');
  if(!state.user.admin)return title+panel('Admin access',
    form('claim',field('Commissioner setup key','key','password'),'Enable admin access'));
  const tabs='<nav class="commissioner-tabs" aria-label="Commissioner sections">'+
    '<a href="/admin" '+(!bracket&&!participants?'aria-current="page"':'')+'><strong>Bowl games</strong><span>Schedule matchups and set lines</span></a>'+
    '<a href="/admin/bracket" '+(bracket?'aria-current="page"':'')+'><strong>Playoff bracket</strong><span>Set up rounds and advancement</span></a>'+
    '<a href="/admin/participants" '+(participants?'aria-current="page"':'')+'><strong>Manage participants</strong><span>View contacts, sheets, and payments</span></a></nav>';
  if(participants)return '<div class="commissioner-heading">'+heading('Commissioner')+tabs+'</div>'+participantList();
  const seasonImport='<div class="import-panel gap"><label>CFBD season<input id="cfbd-year" type="number" min="2000" max="2099" value="'+
    (cfbdYear||new Date().getFullYear()-(new Date().getMonth()<2?1:0))+'"></label><div class="tools">'+
    (bracket?'<button type="button" data-action="preview-cfp">Preview CFBD bracket</button>'+
      '<button type="button" class="secondary" data-action="sample-cfp">Preview 2025 example</button>':
      '<button type="button" data-action="find-cfbd">Find CFBD bowl games</button>')+
    '</div><div id="cfbd-results" aria-live="polite">'+(bracket?'':seasonResults())+'</div>'+
    '<p id="cfbd-line-status" role="status"></p></div>';
  const entry='<div id="game-drafts">'+draftForm({},bracket)+'</div>'+
    '<div class="tools gap"><button type="button" class="secondary" data-action="add-draft">Add another game</button>'+
    '<button type="button" class="secondary" data-action="duplicate-draft">Duplicate last game</button>'+
    '<button type="button" data-action="save-drafts">Save games</button></div>';
  const games=state.games.filter(game=>(game.section===playoffSection)===bracket).sort((a,b)=>a.kickoff-b.kickoff);
  const recordImport=bracket&&games.length?'<div class="import-panel">'+
    '<p>Use the CFBD season above to fill missing records and update recent results and scoring averages for saved playoff teams.</p>'+
    '<button type="button" class="secondary" data-action="bracket-records">Import team stats</button></div>':'';
  const edits=bracket?games.map(game=>lineupGame(game,true)).join(''):bowlLineup(games);
  const results=games.filter(game=>game.kickoff<=Date.now()).map(game=>{
    const slots=state.slots[game.id];
    if(!slots.away.actual||!slots.home.actual)return '<p class="gap">'+esc(game.bowl)+' awaits earlier playoff results.</p>';
    const scores=['away','home'].map(side=>field(esc(slots[side].actual)+' final score',side,'number',
      'min="0" max="500" step="1" value="'+esc(game[side+'_score'])+'"')).join('');
    return '<div class="gap"><h3>'+esc(game.bowl)+'</h3>'+form('result',gameId(game)+scores+
      '<button type="button" class="secondary" data-final-game="'+esc(game.id)+'">Find CFBD final</button>','Save final score')+'</div>';
  }).join('');
  return '<div class="commissioner-heading">'+heading('Commissioner')+tabs+'</div>'+
    panel(bracket?'Create playoff matchup':'Schedule bowl games', seasonImport+recordImport+entry)+
    panel(bracket?'Playoff lineup':'Scheduled game lineup',edits||'Saved games will appear here in kickoff order.')+
    panel('Record results',results||'Results open at kickoff.');
}

function tiebreaker(sheet) {
  const final = state.games.find(game=>game.championship);
  if (!final) return '';
  const guess = state.guess;
  const print='<p class="printonly saved-score">Total points: '+esc(guess?.total??'_____')+
    '</p><p class="printonly blank-score">Total points: _____</p>';
  const fields=field('Total points for both teams','total','number','min="0" max="1000" step="1" inputmode="numeric" value="'+esc(guess?.total)+'"');
  const control=sheet && !sheetsLocked() && !final.winner
    ? form('tiebreaker',fields,'Save total guess')
    : '<p>'+(guess?'Your guess: '+esc(guess.total)+' total points':'No total guess saved.')+'</p>';
  return panel('Championship tiebreaker','<p>Guess how many points both teams will score in the College Football Playoff National Championship. '+
    'If you expect a 31–24 final score, enter 55. If sheets finish tied on points, the closest guess wins the tiebreaker.</p>'+
    '<div class="noprint">'+control+'</div>'+print);
}

const paymentOptions=[
  ['fun','Not paying - just for fun'],['venmo','Venmo'],['check','Check'],['cash','Cash'],['other','Other']
];
const paymentLabel=method=>paymentOptions.find(([key])=>key===method)?.[1]||'Payment method pending';

function emailUpdatePanel(){
  return '<section class="panel" id="league-email"><h2>Email update</h2>'+
    '<button type="button" data-action="generate-update">Generate update</button>'+
    '<p class="muted gap" role="status" data-email-status></p><div data-email-draft></div></section>';
}

const emailHeadings=['Finals so far','New finals','Some stats for nerds like myself','What’s next'];
const emailLabels=['Leading the pot','Leading the standings','Final pot standings','Final standings',
  'Safest pick','Toughest pick','Biggest loser','Most points since the last update','Most points since the start','Next game'];
const emailHyphens=value=>value.replace(/[\u2010-\u2015\u2212]/g,'-');

function emailUpdateText(data){
  const season=data.season+'-'+String(data.season+1).slice(-2);
  const subject=season+' Bowl Pick’em '+(data.finished?'Final Update':data.lastSent?'Update':'Welcome Email');
  const names=list=>{
    const shown=list.slice(0,4);
    if(list.length>4)return shown.join(', ')+' and '+(list.length-4)+' more';
    return shown.length>1?shown.slice(0,-1).join(', ')+' and '+shown.at(-1):shown[0]||'';
  };
  const stat=market=>market.name+(market.detail?' ('+market.detail+')':'')+' - '+market.correct+'/'+market.picks+
    ' picks correct ('+Math.round(100*market.correct/market.picks)+'%).';
  const {participants,sheets,paid}=data.league;
  const pot='$'+(paid*entryFee).toLocaleString('en-US');
  const intro=data.lastSent?'Here’s where things stand. ':'Welcome to Bowl Pick’em! ';
  const body=[subject,'Hey, everyone!',intro+'We have '+participants+' '+(participants===1?'person':'people')+', '+sheets+' '+
    (sheets===1?'sheet':'sheets')+', and '+pot+' in the winner-takes-all pot.'];
  if(!data.released){
    if(data.deadline)body.push('Make your picks by '+localDateTime.format(data.deadline)+'. Sheets lock at the first kickoff.');
    body.push('Each correct team pick is worth 2 points, and each correct Over/Under total is worth 1 point.');
  }else{
    if(data.leaders.length)body.push((data.finished?(data.eligible?'Final pot standings: ':'Final standings: '):
      data.eligible?'Leading the pot: ':'Leading the standings: ')+names(data.leaders.map(entry=>entry.name))+
      ' with '+data.leaders[0].points+' points.');
    if(data.changed.length){
      const results=data.changed.slice(-6).map(game=>game.name+' - '+
        (game.awayScore==null||game.homeScore==null?(game[game.winner]||'Winner')+' won':
          game.away+' '+game.awayScore+', '+game.home+' '+game.homeScore));
      if(data.changed.length>6)results.push('See standings for the other '+(data.changed.length-6)+' results.');
      body.push(data.lastSent?'New finals':'Finals so far',results.join('\n'));
      const highlights=[];
      if(data.safest)highlights.push('Safest pick: '+stat(data.safest));
      if(data.safest&&data.upset&&data.upset.correct/data.upset.picks<data.safest.correct/data.safest.picks)
        highlights.push('Toughest pick: '+stat(data.upset));
      if(data.topRecent.length)highlights.push((data.lastSent?'Most points since the last update: ':'Most points since the start: ')+
        names(data.topRecent)+' earned '+data.best+' points.');
      if(data.biggestLoser)highlights.push('Biggest loser: '+names(data.biggestLoser.names)+' - '+data.biggestLoser.count+
        ' incorrect '+(data.biggestLoser.count===1?'pick':'picks')+' '+(data.lastSent?'since the last update.':'so far.'));
      if(highlights.length)body.push('Some stats for nerds like myself',...highlights);
    }else if(data.lastSent)body.push('No new finals have been recorded since the last update.');
  }
  if(data.next)body.push('What’s next','Next game: '+data.next.name+' on '+localDateTime.format(data.next.kickoff)+'.');
  body.push('Standings: '+location.origin+'/standings\nUpcoming games: '+location.origin+'/upcoming',
    (data.finished?'Thanks for playing!':'Good luck, and reach out if you have any questions.')+'\nWill');
  return {subject,body:emailHyphens(body.join('\n\n'))};
}

function formattedEmailBody(body){
  return body.trim().split(/\n\s*\n/).map((block,index)=>{
    if(index===0)return '<h1>'+esc(block)+'</h1>';
    if(emailHeadings.includes(block))return '<h2>'+esc(block)+'</h2>';
    return '<p>'+block.split('\n').map(line=>{
      const colon=line.indexOf(':');
      const label=line.slice(0,colon);
      const value=line.slice(colon+1).trim();
      if((label==='Standings'||label==='Upcoming games')&&/^https?:\/\/[^\s]+$/.test(value))
        return '<a href="'+esc(value)+'">'+esc(label)+'</a>';
      return emailLabels.includes(label)?'<strong>'+esc(label)+':</strong> '+esc(value):esc(line);
    }).join('<br>')+'</p>';
  }).join('');
}

let emailDraft;
function updateEmailLink(panel){
  const draft=panel.querySelector('[data-email-draft]');
  const subject=draft.querySelector('[data-email-subject]').value;
  const text=draft.querySelector('[data-email-body]').value;
  draft.querySelector('[data-email-preview]').innerHTML=formattedEmailBody(text);
  const body=text.replace(/\r?\n/g,'\r\n');
  const recipients=emailDraft.recipients.map(address=>encodeURIComponent(address)).join(',');
  const link=draft.querySelector('[data-email-open]');
  if(link)link.href='mailto:?bcc='+recipients+'&subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
}

async function generateEmailUpdate(button){
  const panel=button.closest('#league-email');
  const status=panel.querySelector('[data-email-status]');
  button.disabled=true;
  status.textContent='Generating update…';
  try{
    const response=await fetch('/api/league-update');
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Could not generate the draft.');
    emailDraft={snapshot:data.snapshot,lastSent:data.lastSent,recipients:data.recipients};
    const count=emailDraft.recipients.length;
    const draft=emailUpdateText(data);
    panel.querySelector('[data-email-draft]').innerHTML=
      '<label>BCC <input readonly data-email-bcc value="'+esc(emailDraft.recipients.join(', '))+'"></label>'+
      '<label>Subject <input data-email-subject value="'+esc(draft.subject)+'"></label>'+
      '<div class="email-preview" data-email-preview></div>'+
      '<details class="gap"><summary>Edit message</summary><label>Message <textarea data-email-body rows="14">'+esc(draft.body)+'</textarea></label></details>'+
      '<div class="tools gap">'+(count?'<a class="button" data-email-open>Open email draft</a>':'')+
        '<button type="button" class="secondary" data-action="copy-formatted-update">Copy formatted message</button>'+
        (count?'<button type="button" class="secondary" data-action="mark-update-sent">Mark as sent</button>':'')+'</div>'+
      '<p class="muted">Open email draft fills in BCC, subject, and a plain-text message. To keep the headings and bold text, copy the formatted message here and paste it over the body in your mail app. Mark the update as sent after sending.</p>'+
      '<p class="muted" role="status" data-email-copy-status></p>';
    updateEmailLink(panel);
    status.textContent=count?count+' participant '+(count===1?'address.':'addresses.')+
      (data.lastSent?' Last sent '+localDateTime.format(data.lastSent)+'.':''):'No participants have a usable email address.';
  }catch(error){status.textContent=error.message}
  finally{button.disabled=false}
}

async function copyFormattedUpdate(button){
  const draft=button.closest('[data-email-draft]');
  const plain=draft.querySelector('[data-email-body]').value;
  const status=draft.querySelector('[data-email-copy-status]');
  try{
    await navigator.clipboard.write([new ClipboardItem({
      'text/html':new Blob([formattedEmailBody(plain)],{type:'text/html'}),
      'text/plain':new Blob([plain],{type:'text/plain'})
    })]);
    status.textContent='Formatted message copied. Paste it into your email draft.';
  }catch{
    status.textContent='Formatted copy is unavailable in this browser. Select and copy the preview above.';
  }
}

async function markEmailUpdateSent(button){
  if(!emailDraft||!window.confirm('Mark this update as sent? The next draft will start from these results.'))return;
  const panel=button.closest('#league-email');
  const status=panel.querySelector('[data-email-status]');
  button.disabled=true;
  try{
    const {snapshot,lastSent}=emailDraft;
    const response=await fetch('/api/league-update-sent',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({snapshot,lastSent})});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'Could not mark the update as sent.');
    panel.querySelector('[data-email-draft]').replaceChildren();
    emailDraft=null;
    status.textContent='Update marked sent at '+localDateTime.format(data.sentAt)+'.';
  }catch(error){status.textContent=error.message;button.disabled=false}
}

function participantList(){
  const people=new Map();
  for(const entry of state.participants){
    if(!people.has(entry.username))people.set(entry.username,{...entry,sheets:[]});
    if(entry.id)people.get(entry.username).sheets.push(entry);
  }
  const cards=[...people.values()].map(person=>{
    const sheets=person.sheets.map(sheet=>{
      const forFun=sheet.payment_method==='fun';
      const notes=[paymentLabel(sheet.payment_method),sheet.payment_other,
        sheet.estimated_mail_date?'Estimated mail date '+sheet.estimated_mail_date:''].filter(Boolean);
      return '<li class="participant-sheet"><div><strong>'+esc(sheet.name)+'</strong><p>'+notes.map(esc).join(' · ')+'</p></div>'+
        '<span class="tag">'+(forFun?'Just for fun':sheet.paid_at?'Paid':'Unpaid')+'</span>'+
        (forFun?'':'<button type="button" class="secondary" data-payment-sheet="'+esc(sheet.id)+'" data-paid="'+
          (!sheet.paid_at)+'">'+(sheet.paid_at?'Mark unpaid':'Mark paid')+'</button>')+'</li>';
    }).join('');
    return '<section class="panel participant-card"><h3>'+esc(person.full_name||person.username)+'</h3>'+
      '<p class="muted">'+[person.full_name?person.username:'Full name unavailable',person.email||'Email unavailable'].map(esc).join(' · ')+'</p>'+
      (sheets?'<ul>'+sheets+'</ul>':'<p class="gap">No sheets yet.</p>')+'</section>';
  }).join('');
  return '<h2>Manage participants</h2><p class="participant-summary">$'+entryFee+' per sheet · Winner takes all · '+
    state.paidEntries+' paid · $'+(state.paidEntries*entryFee).toLocaleString('en-US')+' pot</p>'+
    emailUpdatePanel()+(cards||'<p>No participants yet.</p>');
}

function paymentFields(sheet={}){
  const payment=state.payment||{};
  const options=paymentOptions.map(([value,label])=>'<option value="'+value+'" '+
    (sheet.payment_method===value?'selected':'')+'>'+label+'</option>').join('');
  return '<label>How will you pay?<select name="paymentMethod"><option value="">Decide later</option>'+
    options+'</select></label><div class="payment-note" data-payment-for="venmo" hidden>'+
    '<strong>'+esc(payment.venmo||'Venmo')+'</strong>'+
    (payment.last4?'<span>Phone verification · last four digits: '+esc(payment.last4)+'</span>':'')+'</div>'+
    '<div class="payment-note" data-payment-for="check cash" hidden><strong>Mail payment to</strong>'+
    (payment.address?'<address>'+esc(payment.address)+'</address>':
      '<p>Email <a href="mailto:will.augustine@outlook.com">will.augustine@outlook.com</a> for the mailing address.</p>')+
    '<label>Estimated mail date <small>Optional</small><input type="date" name="estimatedMailDate" value="'+
    esc(sheet.estimated_mail_date)+'"></label></div>'+
    '<label data-payment-for="other" hidden>Other payment method<input name="paymentOther" maxlength="80" value="'+
    esc(sheet.payment_other)+'" placeholder="Up to 80 characters"></label>';
}

function syncPayment(form){
  const method=form.elements.namedItem('paymentMethod').value;
  for(const group of form.querySelectorAll('[data-payment-for]')){
    group.hidden=!group.dataset.paymentFor.split(' ').includes(method);
    group.querySelectorAll('input').forEach(input=>input.disabled=group.hidden);
  }
  form.elements.namedItem('paymentOther').required=method==='other';
}

function nextSheetName(name,sheets){
  if(!sheets.length)return name;
  const numbered=index=>name.slice(0,40-String(index).length-1)+' '+index;
  const taken=new Set(sheets.map(sheet=>sheet.name.toLowerCase()));
  let index=sheets.length+1;
  while(taken.has(numbered(index).toLowerCase()))index++;
  return numbered(index);
}

function sheetsPage(){
  const {sheet,sheets,user,games,sheetDeadline}=state;
  const locked=sheetsLocked();
  const count=games.length+games.filter(game=>game.total_line!=null).length+Number(games.some(game=>game.championship));
  const savedCount=entry=>entry.picks_saved+entry.has_tiebreaker;
  const missing=entry=>Math.max(0,count-savedCount(entry));
  const sheetCards=sheets.map(entry=>{
    const remaining=missing(entry);
    const message=!count?'Schedule pending':remaining?remaining+' pick'+(remaining===1?'':'s')+' missing':'All picks complete';
    const stat=(label,value)=>'<span><strong>'+value+'</strong><small>'+label+'</small></span>';
    return '<div class="sheet-card'+(locked?'':' sheet-card-deletable')+'"><button type="button" class="sheet-select secondary" data-sheet-select="'+esc(entry.id)+'" aria-pressed="'+
      (entry.id===sheet?.id)+'"><strong>'+esc(entry.name)+'</strong><span class="sheet-card-stats">'+
      stat('Points',entry.points)+stat('Remaining',entry.remaining)+stat('Rank',entry.rank==null?'—':'#'+entry.rank)+'</span>'+
      '<span class="'+(remaining?'pick-warning':'muted')+'">'+
      message+'</span><small>'+esc(paymentLabel(entry.payment_method))+'</small></button>'+
      (locked?'':'<button type="button" class="sheet-delete" data-delete-sheet="'+esc(entry.id)+'" aria-label="Delete '+esc(entry.name)+'">×</button>')+'</div>';
  }).join('');
  const create=form('sheet',field('Sheet name','name','text',
    'maxlength="40" value="'+esc(nextSheetName(user.name,sheets))+'"')+
    '<p class="muted">$'+entryFee+' per sheet to enter the pot. Winner takes all. You can make picks while you decide how to pay.</p>'+
    paymentFields(),'Create sheet');
  const payment=sheet?form('sheet-payment','<p class="muted">$'+entryFee+' per sheet. Only confirmed paid entries are eligible for the winner-takes-all pot.</p>'+
    paymentFields(sheet),'Save payment method'):'';
  const dialog=(id,title,content)=>'<dialog class="sheet-dialog" id="'+id+'" aria-labelledby="'+id+'-title">'+
    '<div class="row"><h2 id="'+id+'-title">'+title+'</h2><button type="button" class="quiet" data-action="close-sheet-dialog">Close</button></div>'+
    content+'<p class="pick-warning" data-dialog-status role="alert"></p></dialog>';
  const title=sheet?esc(sheet.name):'My pick sheets';
  const actions='<div class="tools noprint">'+
    (sheet?'<button type="button" class="secondary" data-action="open-rename-sheet">Rename sheet</button>':'')+
    '<a class="button secondary" target="_blank" rel="noopener" href="/sheets/print">Print blank sheet</a>'+
    (sheet?'<a class="button secondary" target="_blank" rel="noopener" data-print-saved href="/sheets/print?sheet='+encodeURIComponent(sheet.id)+'">Print saved sheet</a>'+
      '<a class="button secondary" data-compare-link href="/sheets/compare?sheet='+encodeURIComponent(sheet.id)+'">Compare sheets</a>':'')+'</div>';
  const banner='<div class="sheet-deadline noprint" role="status"><strong>'+
    (sheetDeadline==null?'Sheet deadline pending':locked?'All sheets locked at '+esc(localDateTime.format(sheetDeadline)):
      'All sheets lock at '+esc(localDateTime.format(sheetDeadline)))+'</strong><p>'+
    (sheetDeadline==null?'The first scheduled kickoff sets the deadline for every sheet.':
      locked?'You can still view and print your picks.':'Finish all your picks before the first kickoff.')+'</p></div>';
  const manager='<section class="panel sheet-setup noprint"><div class="row"><h2>Your sheets</h2>'+
    (!locked?'<button type="button" data-action="open-new-sheet">New sheet</button>':'')+'</div>'+
    (sheetCards?'<div class="sheet-card-list">'+sheetCards+'</div>':'<p class="muted">You haven’t created a sheet yet.</p>')+'</section>';
  const paymentControl=sheet?'<div class="tools noprint"><span>'+esc(paymentLabel(sheet.payment_method))+'</span>'+
    '<button type="button" class="secondary" data-action="open-sheet-payment">Edit payment</button></div>':'';
  return banner+manager+
    '<section class="sheet-masthead noprint"><div><span class="eyebrow">'+(sheet?'Active sheet':'My pick sheets')+'</span><h1>'+title+'</h1>'+
    (sheet?'<p>'+savedCount(sheet)+' of '+count+' picks saved</p>':'')+'</div>'+
    actions+'</section>'+
    paymentControl+(!locked?dialog('new-sheet-dialog','New sheet',create):'')+
    (!locked&&sheets.length?dialog('delete-sheet-dialog','Delete sheet',
      '<form data-op="sheet-delete"><input type="hidden" name="sheet">'+
      '<p>Permanently delete <strong data-delete-sheet-name></strong> and its saved picks? This sheet will be removed from contention for the pot.</p>'+
      '<div class="tools"><button type="button" class="secondary" data-action="close-sheet-dialog" autofocus>Cancel</button>'+
      '<button type="submit" class="sheet-delete-confirm">Delete sheet</button></div></form>'):'')+
    (sheet?dialog('sheet-rename-dialog','Rename sheet',form('sheet-rename',
      field('Sheet name','name','text','maxlength="40" autofocus value="'+esc(sheet.name)+'"'),'Save name'))+
      dialog('sheet-payment-dialog','Payment for '+esc(sheet.name),payment):'')+
    '<div class="saved-sheet-details printonly"><h1>'+title+'</h1><p>Sheet owner: '+esc(user.name)+'</p></div>'+
    '<div class="blank-sheet-details printonly"><h1>Blank pick sheet</h1><p>Sheet name: ____________________ &nbsp; Sheet owner: ____________________</p></div>'+
    panel('Bowl picks',schedule(Boolean(sheet)&&!locked,true))+
    '<div id="sheet-playoff">'+playoffBracket(Boolean(sheet)&&!locked)+'</div>'+tiebreaker(sheet)+
    '<dialog id="bracket-team-info"><div class="team-dialog-body"></div><form method="dialog"><button>Close</button></form></dialog>';
}

function playoffBracket(interactive,paper=null, sheetPicks=state.picks){
  const games=state.games.filter(game=>game.section===playoffSection);
  if(!games.length)return '';
  const byId=new Map(games.map(game=>[game.id,game]));
  const teams=new Map();
  for(const game of games){
    for(const side of ['away','home']){
      if(!game[side+'_source']&&game[side])teams.set(game[side],{game,side});
    }
  }
  const saved=new Map((paper==='blank'?[]:sheetPicks).map(pick=>[pick.game,pick]));
  const positions=new Map();
  const sources=game=>[game.away_source,game.home_source].filter(id=>byId.has(id));
  const feederIds=new Set(games.flatMap(sources));
  let nextRow=0;
  function position(game){
    if(positions.has(game.id))return positions.get(game.id);
    const feeders=sources(game).map(id=>position(byId.get(id)));
    const row=feeders.length?Math.round((feeders[0].row+feeders.at(-1).row)/2):nextRow;
    if(!feeders.length)nextRow+=4;
    const cell={row,column:feeders.length?Math.max(...feeders.map(item=>item.column))+1:0};
    positions.set(game.id,cell);
    return cell;
  }
  for(const game of games.filter(entry=>!feederIds.has(entry.id)))position(game);
  const columnCount=Math.max(...[...positions.values()].map(entry=>entry.column))+1;
  const roundNames=['First round','Quarterfinals','Semifinals','Championship'].slice(Math.max(0,4-columnCount));
  const headings=Array.from({length:columnCount},(_,index)=>'<h3 class="bracket-round" data-column="'+
    (index+1)+'">'+(roundNames[index]||'Round '+(index+1))+'</h3>').join('');
  const cards=games.filter(game=>positions.has(game.id)).map(game=>{
    const {row,column}=positions.get(game.id);
    if(paper){
      const feeders=sources(game);
      const pick=saved.get(game.id);
      const winner=pick?.team||game[pick?.side];
      const label=name=>{
        const profile=teams.get(name);
        return esc(profile?sheetTeamLabel(profile.game,profile.side,name):name);
      };
      const entry=(name,marked)=>'<div class="paper-bracket-slot">'+
        (marked?'<mark class="paper-marked">'+label(name)+'</mark>':label(name))+'</div>';
      const next=games.find(match=>sources(match).includes(game.id));
      const bye=next&&['away','home'].find(side=>!next[side+'_source']&&next[side]);
      const rows=feeders.length?entry(winner||'',Boolean(winner)):
        ['away','home'].map(side=>entry(game[side],winner===game[side])).join('')+
        (bye?'<div class="paper-bracket-bye">'+entry(next[bye],false)+'</div>':'');
      return '<article class="bracket-matchup paper-bracket-entry" aria-label="'+esc(game.bowl)+'" data-column="'+
        (column+1)+'" data-row="'+(row+2)+'"><div>'+rows+'</div><small class="paper-bracket-time">'+
        esc(localDateTime.format(game.kickoff))+'</small></article>';
    }
    const picks=['away','home'].map(side=>{
      const feeder=game[side+'_source'];
      const slot=state.slots[game.id][side];
      const name=feeder?(saved.get(feeder)?.team||slot.actual):game[side];
      if(!name)return '<div class="bracket-tbd">—</div>';
      const profile=teams.get(name);
      const metadata=profile?.game||game;
      const key=profile?.side||side;
      const rank=metadata[key+'_rank'];
      const record=metadata[key+'_record'];
      const pick=saved.get(game.id);
      const selected=pick?.team?pick.team===name:pick?.side===side;
      const disabled=!interactive||sheetsLocked()||game.winner||!slot.viable.includes(name);
      return '<div class="bracket-team"><button class="bracket-pick '+(selected?'chosen':'secondary')+'" aria-pressed="'+
        Boolean(selected)+'" data-game="'+esc(game.id)+'" data-side="'+side+'" data-team="'+esc(name)+'" '+(feeder?'data-feed ':'')+
        (disabled?'disabled':'')+'><span>'+(rank?'#'+esc(rank)+' ':'')+esc(name)+'</span>'+
        (record?'<small>'+esc(record)+'</small>':'')+'</button>'+
        '<button class="team-info secondary noprint" type="button" data-info-game="'+esc(metadata.id)+'" data-info-side="'+key+
        '" aria-label="About '+esc(name)+'" title="Team information">ⓘ</button></div>';
    }).join('');
    const missing=state.sheet&&!saved.has(game.id);
    const name=game.bowl||roundNames[column]||'Playoff game';
    const kickoff=bracketKickoff.format(game.kickoff);
    const header='<div class="bracket-matchup-heading"><h4>'+esc(name)+'</h4>'+
      '<time datetime="'+new Date(game.kickoff).toISOString()+'">'+esc(kickoff)+'</time>'+
      (game.winner?'<small class="bracket-final noprint">'+esc(finalScoreLabel(game))+'</small>':'')+'</div>';
    return '<article class="bracket-matchup'+(missing?' bracket-missing':'')+'" title="'+esc(name+(missing?' · Pick missing':''))+
      '" aria-label="'+esc(name+' · '+kickoff+(missing?' · Pick missing':''))+'" data-column="'+(column+1)+'" data-row="'+(row+2)+'">'+header+picks+'</article>';
  }).join('');
  const connectors=games.flatMap(game=>{
    const target=positions.get(game.id);
    return sources(game).map(id=>{
      const source=positions.get(id);
      return '<div class="bracket-connector" aria-hidden="true" data-column="'+(source.column+1)+'" data-row="'+
        (source.row+2)+'" data-columns="'+(target.column-source.column)+'" data-delta="'+(target.row-source.row)+'"></div>';
    });
  }).join('');
  const bracket='<div class="bracket-scroll" tabindex="0" aria-label="Playoff bracket, scroll to see later rounds"><div class="bracket-grid'+(paper?'':' bracket-with-kickoffs')+'" data-columns="'+
    columnCount+'">'+(paper?'':headings+connectors)+cards+'</div></div>';
  if(paper)return '<section class="paper-section paper-playoff"><h2>College Football Playoff Bracket</h2>'+
    '<p class="paper-instructions">Circle each first-round winner and write your winners on the lines for later rounds. Teams with a bye start in the second round. Each correct winner earns 2 points.</p>'+bracket+'</section>';
  return panel('College Football Playoff','<p class="bracket-help">Pick one winner per matchup, starting in the first round. Each winner you pick moves into the next round, where you pick again. Teams with a bye start in the second round. Each correct winner earns 2 points. An amber outline marks a missing pick.</p>'+
    bracket);
}

function paperMatchup(game,saved,teamPicks,totalPicks){
  const lineNumber=value=>value>0?'+'+value:String(value);
  function team(side){
    const spread=game.home_spread;
    const signedSpread=side==='home'?spread:-spread;
    const line=spread!=null
      ?favoriteSpread(signedSpread,'paper-favorite')
      :(game[side+'_moneyline']==null?'':' '+esc(lineNumber(game[side+'_moneyline'])));
    const picked=saved&&teamPicks.get(game.id)===side;
    const label=esc(sheetTeamLabel(game,side,game[side]))+line;
    return '<div class="paper-team paper-'+side+'"><strong>'+
      (picked?'<mark class="paper-marked">'+label+'</mark>':label)+'</strong>'+
      (game[side+'_fact']?'<p>'+esc(game[side+'_fact'])+'</p>':'')+'</div>';
  }
  const total=game.total_line;
  const totalOptions=['under','over'].map(side=>{
    const picked=saved&&totalPicks.get(game.id)===side;
    const label=side==='under'?'Under':'Over';
    return '<span>'+(picked?'<mark class="paper-marked">'+label+'</mark>':label)+'</span>';
  }).join('');
  const shared=[game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean);
  return '<article class="paper-game"><h3>'+esc(game.bowl)+' ('+esc(localDateTime.format(game.kickoff))+')</h3>'+
    (shared.length?'<p class="paper-game-meta">'+shared.map(esc).join(' · ')+'</p>':'')+
    '<div class="paper-matchup'+(total!=null?' paper-has-total':'')+'">'+team('away')+
    '<strong class="paper-versus">vs.</strong>'+team('home')+
    (total!=null?'<div class="paper-total"><strong>'+esc(total)+' Points</strong><div>'+totalOptions+'</div></div>':'')+
    '</div></article>';
}

function printableSheet(){
  const requested=printParams.get('sheet');
  const all=printParams.has('all');
  const saved=all||requested!==null;
  const entries=all?state.printSheets||[]:requested&&state.sheet?.id===requested?[state]:saved?[]:[{}];
  const choices=saved&&state.sheets.length?'<label>Sheet<select id="print-sheet-select">'+
    (all?'<option selected value="">All sheets</option>':'')+state.sheets.map(sheet=>'<option value="'+esc(sheet.id)+'" '+
      (sheet.id===requested?'selected':'')+'>'+esc(sheet.name)+'</option>').join('')+'</select></label>'+
    (!all?'<a class="button secondary" href="/sheets/print?all=1">Print all sheets</a>':''):'';
  return '<div class="paper-toolbar noprint"><a href="/sheets">Back to My Pick Sheets</a>'+choices+
    (entries.length?'<button type="button" data-action="print-paper">Print / Save as PDF</button>':'')+'</div>'+
    (entries.length?entries.map(paperDocument).join(''):'<p>No saved sheets are available. Sign in as the sheet owner.</p>');
}

function paperDocument({sheet=null,picks=[],totals=[],guess=null}){
  const saved=Boolean(sheet);
  const identity=(label,value,highlight=false)=>'<div class="paper-field"><span>'+label+'</span><span class="paper-fill">'+
    (highlight&&value!=null?'<mark class="paper-marked">'+esc(value)+'</mark>':esc(value))+'</span></div>';
  const payments=paymentOptions.map(([key,label])=>'<span><span class="paper-checkbox" aria-hidden="true">'+
    (sheet?.payment_method===key?'✓':'')+'</span> '+esc(key==='fun'?'Not Paying':label)+
    (key==='other'?': <span class="paper-fill paper-other">'+esc(sheet?.payment_other)+'</span>':'')+'</span>').join('');
  const teamPicks=new Map(picks.map(pick=>[pick.game,pick.side]));
  const totalPicks=new Map(totals.map(pick=>[pick.game,pick.side]));
  const groups=new Map(sections.filter(section=>section!==playoffSection).map(section=>[section,[]]));
  for(const game of state.games){
    if(game.section===playoffSection)continue;
    if(!groups.has(game.section))groups.set(game.section,[]);
    groups.get(game.section).push(game);
  }
  const bowls=[...groups].filter(([,games])=>games.length).map(([section,games])=>
    '<section class="paper-section"><div class="paper-instructions"><h2>'+esc(section)+'</h2>'+
    pickInstructions(section,!saved)+'</div>'+
    games.map(game=>paperMatchup(game,saved,teamPicks,totalPicks)).join('')+'</section>').join('');
  const tiebreak=state.games.some(game=>game.championship)?'<section class="paper-section paper-tiebreak"><h2>Tie Breaker</h2>'+
    '<p>This only applies when sheets finish with equal points.</p><div class="paper-tiebreak-fields">'+
    '<strong>How many points will both teams score in the College Football Playoff National Championship?</strong>'+
    identity('Total points:',guess?.total,true)+'</div></section>':'';
  return '<article class="paper-sheet" aria-label="'+(saved?'Saved pick sheet':'Blank pick sheet')+'">'+
    '<div class="paper-identification">'+identity('Sheet name:',sheet?.name)+identity('Sheet owner:',sheet?state.user.name:'')+
    (saved?'':identity('Email:',''))+'</div>'+
    (saved?'':'<div class="paper-payments"><span>Paying via:</span>'+payments+'</div>')+
    bowls+playoffBracket(false,saved?'saved':'blank',picks)+tiebreak+
    (!state.games.length?'<p>No games are on the schedule yet.</p>':'')+'</article>';
}

function positionBracket(){
  for(const grid of main.querySelectorAll('.bracket-grid')){
  grid.style.setProperty('--rounds',grid.dataset.columns);
  for(const cell of grid.querySelectorAll('[data-column]')){
    cell.style.gridColumn=cell.dataset.column;
    cell.style.gridRowStart=cell.dataset.row||'1';
    if(cell.dataset.delta!==undefined){
      cell.style.setProperty('--advance-columns',cell.dataset.columns);
      cell.style.setProperty('--advance-distance',Math.abs(Number(cell.dataset.delta)));
      cell.classList.toggle('connector-up',Number(cell.dataset.delta)<0);
    }
  }
  }
}

async function showTeamInfo(gameId,side){
  const game=state.games.find(entry=>entry.id===gameId);
  const dialog=main.querySelector('#bracket-team-info');
  if(!game||!dialog)return;
  const info=[['Playoff seed',game[side+'_seed']],['CFP rank',game[side+'_rank']],['Overall record',game[side+'_record']],
    ['Conference',game[side+'_conference']],['Conference record',game[side+'_conference_record']]]
    .filter(([,value])=>value);
  dialog.querySelector('.team-dialog-body').innerHTML='<h2 id="team-dialog-title">'+esc(game[side])+'</h2>'+
    (info.length?'<dl>'+info.map(([label,value])=>'<dt>'+label+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl>':'')+
    (game[side+'_fact']?'<p>'+esc(game[side+'_fact'])+'</p>':'')+
    '<div class="bracket-team-stats" aria-live="polite"><p>Loading team stats…</p></div>';
  dialog.setAttribute('aria-labelledby','team-dialog-title');
  dialog.showModal();
  const target=dialog.querySelector('.bracket-team-stats');
  try{
    const params=new URLSearchParams({game:gameId,side});
    const response=await fetch('/api/bracket-team?'+params);
    if(!response.ok)throw Error('Team stats unavailable');
    const {season,stats}=await response.json();
    if(!target.isConnected||!dialog.open)return;
    if(!stats){target.textContent='Recent results and scoring averages are unavailable.';return}
    target.innerHTML='<h3>'+esc(season)+' regular season</h3><dl>'+
      '<dt>Points scored per game</dt><dd>'+stats.pointsFor.toFixed(1)+'</dd>'+
      '<dt>Points allowed per game</dt><dd>'+stats.pointsAgainst.toFixed(1)+'</dd></dl>'+
      '<h3>Recent results <small>Newest first</small></h3><ul>'+stats.recent.map(game=>{
        const result=game.scored>game.allowed?'W':game.scored<game.allowed?'L':'T';
        return '<li><span>'+esc(game.opponent)+'</span><strong>'+result+' '+game.scored+'–'+game.allowed+'</strong></li>';
      }).join('')+'</ul>';
  }catch{target.textContent='Recent results and scoring averages could not be loaded.'}
}

function desiredOutcome(game,bracket){
  const pick=state.picks.find(entry=>entry.game===game.id);
  const total=state.totals.find(entry=>entry.game===game.id);
  const slots=state.slots[game.id];
  const team=pick&&(pick.team||slots[pick.side].actual||game[pick.side]);
  const remaining=bracket.get(game.id);
  const best=remaining?.size>1?Math.max(...remaining.values()):0;
  const favored=best&&[...remaining].filter(([,points])=>points===best).map(([name])=>name);
  let outcome='';
  if(favored&&favored.length<remaining.size){
    const detail=team&&!favored.includes(team)?'You picked '+team+'. ':'';
    outcome='<strong class="wish-outcome">'+esc(favored.join(' or ')+' wins')+'</strong>'+
      '<p>'+esc(detail+'Best for your bracket across the remaining rounds.')+'</p>';
  }else if(team&&game.section===playoffSection&&!slots[pick.side].viable.includes(team)&&
    !slots[pick.side==='away'?'home':'away'].viable.includes(team)){
    outcome='<p>'+esc('You picked '+team+', which has been eliminated.')+'</p>';
  }else if(team){
    const line=game.home_spread===null?0:(pick.side==='home'?game.home_spread:-game.home_spread);
    const opponent=game[pick.side==='home'?'away':'home'];
    if(line>1&&opponent){
      outcome='<strong class="wish-outcome">You want either of the following:</strong><ul class="wish-outcome">'+
        '<li>'+esc(team+' wins')+'</li><li>'+esc(opponent+' wins by less than '+line+' points')+'</li></ul>';
    }else{
      const margin=line<0?Math.floor(-line)+1:null;
      outcome='<strong class="wish-outcome">'+esc(team+' wins'+(margin?' by at least '+margin+' '+(margin===1?'point':'points'):''))+'</strong>';
    }
  }
  if(total&&game.total_line!=null){
    outcome+='<div class="wish-total">'+(outcome?'<span class="wish-label">For the total</span>':'')+
      '<strong class="wish-outcome">'+esc('Combined score goes '+total.side+' '+game.total_line)+'</strong></div>';
  }
  return '<div class="wish"><span class="wish-label">What you picked</span>'+
    (outcome||'<p>No pick on this sheet yet.</p>')+'</div>';
}

const liveUpdateTime=new Intl.DateTimeFormat('en-US',{
  hour:'numeric',minute:'2-digit',timeZoneName:'short'
});

function upcomingPage() {
  const games=state.games.filter(game=>!game.winner).sort((a,b)=>a.kickoff-b.kickoff);
  const select=state.sheet?'<label class="upcoming-sheet">Show picks for<select id="sheet">'+state.sheets.map(sheet=>
    '<option value="'+esc(sheet.id)+'" '+(sheet.id===state.sheet.id?'selected':'')+'>'+esc(sheet.name)+'</option>').join('')+'</select></label>':'';
  const groups={live:[],upcoming:[],awaiting:[]};
  const bracket=bracketOutlook(state.games,state.picks);
  for(const game of games){
    const live=game.kickoff<=state.now?state.liveScores?.[game.id]:null;
    const group=live?'live':game.kickoff>state.now?'upcoming':state.now-game.kickoff<6*3600000?'live':'awaiting';
    const slots=state.slots[game.id];
    const away=slots.away.actual||game.away||'TBD';
    const home=slots.home.actual||game.home||'TBD';
    const score=live&&live.away!=null&&live.home!=null;
    const title=score?away+' '+live.away+' – '+home+' '+live.home:away+' vs. '+home;
    const progress=live?[
      live.period?(live.period<=4?'Q'+live.period:'OT '+(live.period-4)):'',
      live.clock,
      live.possession?'Possession: '+live.possession:'',
      'As of '+liveUpdateTime.format(live.updatedAt)
    ].filter(Boolean).map(esc).join(' · '):'';
    const meta=[localDateTime.format(game.kickoff),game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean);
    groups[group].push('<article class="panel upcoming-card"><h3>'+esc(game.bowl)+'</h3>'+
      '<p class="upcoming-matchup">'+esc(title)+'</p><p class="muted">'+meta.map(esc).join(' · ')+'</p>'+
      (progress?'<p class="live-game-progress">'+progress+'</p>':
        group==='live'?'<p class="muted">Scheduled kickoff has passed. Live status is unconfirmed.</p>':'')+
      (state.user?desiredOutcome(game,bracket):'')+'</article>');
  }
  const section=(name,cards,empty='')=>cards.length||empty?'<section class="upcoming-group"><h2>'+name+'</h2>'+
    (cards.join('')||'<p class="muted">'+empty+'</p>')+'</section>':'';
  return heading('Upcoming games')+'<p class="muted live-score-note">We check the schedule shortly before kickoff and start checking for final scores 3 hours after kickoff. Live status may be unavailable.</p>'+
    select+'<div id="game-status-sections">'+section('In progress',groups.live,'No games in progress.')+
    section('Upcoming',groups.upcoming,'No upcoming games.')+section('Awaiting final scores',groups.awaiting)+'</div>';
}


function home() {
  const pending=state.games.filter(game=>!game.winner);
  const upcoming=pending.find(game=>game.kickoff>state.now);
  const matchupLabel=game=>['away','home'].map(side=>state.slots[game.id]?.[side]?.actual||game[side]||'TBD').join(' vs. ');
  const details=game=>[game.location,game.watch_on?'Watch on '+game.watch_on:''].filter(Boolean).map(esc).join(' · ');
  const kickoffTime=game=>'<time datetime="'+new Date(game.kickoff).toISOString()+'">'+esc(localDateTime.format(game.kickoff))+'</time>';
  const kickoff=upcoming?'<h2>'+esc(upcoming.bowl)+'</h2><p>'+esc(matchupLabel(upcoming))+'</p>'+
    kickoffTime(upcoming)+(details(upcoming)?'<small>'+details(upcoming)+'</small>':''):
    '<h2>'+(!state.games.length?'Schedule pending':'No upcoming kickoffs')+'</h2>';
  const deadline=state.sheetDeadline==null?'':'<p class="home-deadline">'+(sheetsLocked()?'Sheets locked':'Picks lock')+
    ' · '+esc(localDateTime.format(state.sheetDeadline))+'</p>';
  const cards=pending.slice(0,6).map(game=>'<article class="home-game">'+kickoffTime(game)+
    '<h3>'+esc(game.bowl)+'</h3><p>'+esc(matchupLabel(game))+'</p>'+
    (details(game)?'<small>'+details(game)+'</small>':'')+
    (game.kickoff<=state.now?'<small class="tag">Awaiting final score</small>':'')+'</article>').join('');
  return '<section class="home-hero"><div class="home-hero-copy"><span class="eyebrow">College football pick’em</span><h1>Bowl Board</h1>'+
    '<div class="home-actions">'+(state.user?link('/sheets','My pick sheets'):link('/login','Sign in to play'))+
    '<a href="/upcoming">Game schedule</a></div>'+deadline+'</div>'+
    '<aside class="home-kickoff"><span class="eyebrow">Next kickoff</span>'+kickoff+'</aside></section>'+
    '<div class="home-overview"><section class="panel home-schedule"><div class="row"><h2>Bowl schedule</h2>'+
    '<a href="/upcoming">All games</a></div>'+
    (cards?'<div class="home-game-list">'+cards+'</div>':'<p class="muted gap">No games are currently scheduled or awaiting a score.</p>')+
    '</section><aside>'+board(true)+'</aside></div>';
}
function render() {
  const user = state.user;
  if(printRoute){
    document.body.classList.add('print-document');
    document.title=printParams.has('all')?'All Pick Sheets':printParams.has('sheet')?'Saved Pick Sheet':'Blank Pick Sheet';
    main.innerHTML=printableSheet();
    positionBracket();
    return;
  }
  document.querySelector('#account').innerHTML = user
    ? esc(user.name)+' <button class="quiet" data-action="logout">Sign out</button>' : link('/login','Sign in');
  document.querySelectorAll('nav a').forEach(anchor=>{
    if (anchor.pathname===path) anchor.setAttribute('aria-current','page');
  });
  if (path==='/'){
    document.body.classList.add('home-page');
    main.innerHTML=home();
  }
  else if(path==='/standings'&&!state.standingsReleased)main.innerHTML=standingsPage();
  else if (!user && path!=='/upcoming') main.innerHTML=auth();
  else if (path==='/login') location.replace('/sheets');
  else if (path==='/admin'||path==='/admin/bracket'||path==='/admin/participants') main.innerHTML=admin();
  else if (path==='/upcoming') main.innerHTML=upcomingPage();
  else if (path==='/standings') main.innerHTML=standingsPage();
  else if(comparisonRoute){
    main.innerHTML=comparisonPage();
    applyComparisonFilters();
  }
  else {
    const bracketScroll=main.querySelector('.bracket-scroll')?.scrollLeft||0;
    const sheetScroll=main.querySelector('.sheet-card-list')?.scrollLeft||0;
    main.innerHTML=sheetsPage();
    main.querySelectorAll('form[data-op="sheet"], form[data-op="sheet-payment"]').forEach(syncPayment);
    positionBracket();
    const bracket=main.querySelector('.bracket-scroll');
    if(bracket)bracket.scrollLeft=bracketScroll;
    const cards=main.querySelector('.sheet-card-list');
    if(cards)cards.scrollLeft=sheetScroll;
    clearTimeout(sheetLockTimer);
    if(state.sheetDeadline!=null&&!sheetsLocked())
      sheetLockTimer=setTimeout(render,Math.min(state.sheetDeadline-Date.now()+25,2147483647));
  }
}

async function mutate(op,body) {
  if (busy) return;
  busy=true;
  try {
    const response=await fetch('/api/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if (!response.ok) throw Error(data.error||'Request failed.');
    if (data.sheet) localStorage.setItem('activeSheet',data.sheet);
    if (op==='sheet-delete'&&localStorage.getItem('activeSheet')===body.sheet) localStorage.removeItem('activeSheet');
    if (op==='logout') {location.assign('/');return}
    if (['login','register'].includes(op)&&path==='/login') {location.replace('/sheets');return}
    await refresh(op==='game-details'||op==='cfbd/bracket-records');
    if(op==='game-details'){
      document.getElementById('lineup-'+body.game)?.querySelector('summary')?.focus();
      if(data.cleared!=null){
        status.textContent='Line saved. '+data.cleared+(data.cleared===1?' affected pick cleared.':' affected picks cleared.');
        return;
      }
    }
    if(op==='cfbd/bracket-records'){
      const detail='Scoring and recent results imported for '+data.teams+(data.teams===1?' team.':' teams.');
      status.textContent=(data.teams?detail:'No completed games matched the saved playoff teams.')+
        (data.count?' Missing team records were filled in.':'')+(data.partial?' One CFBD feed was unavailable.':'');
      return;
    }
    if(op==='sheet-rename')main.querySelector('[data-action="open-rename-sheet"]')?.focus({preventScroll:true});
    status.textContent=op==='sheet-delete'?'Sheet deleted.':op==='sheet-rename'?'Sheet name saved.':'Saved.';
    setTimeout(()=>{if(status.textContent.endsWith('aved.'))status.textContent=''},2500);
  } catch (error) {
    status.textContent=error.message;
    const editStatus=op==='game-details'&&document.getElementById('lineup-'+body.game)?.querySelector('[data-edit-status]');
    if(editStatus)editStatus.textContent=error.message;
    const dialogStatus=main.querySelector('dialog[open] [data-dialog-status]');
    if(dialogStatus)dialogStatus.textContent=error.message;
  } finally {
    busy=false;
  }
}

function showPickStatus(kind,message){
  clearTimeout(pickStatusTimer);
  pickStatus.dataset.kind=kind;
  pickStatus.textContent=message;
  if(kind==='saved')pickStatusTimer=setTimeout(()=>{pickStatus.textContent=''},4500);
}

function paintPick(pick){
  const sameGroup=entry=>entry.game===pick.game&&(entry.kind==='total')===(pick.kind==='total');
  const pending=pickQueue.findLast(sameGroup);
  const saved=(pick.kind==='total'?state.totals:state.picks).find(entry=>entry.game===pick.game);
  const selection=pending||saved;
  for(const button of main.querySelectorAll('button[data-game="'+CSS.escape(pick.game)+'"]')){
    if(!sameGroup(button.dataset))continue;
    const selected=!!selection&&(selection.team&&button.closest('.bracket-team')?
      selection.team===button.dataset.team:selection.side===button.dataset.side);
    button.setAttribute('aria-pressed',String(selected));
    button.classList.toggle('chosen',selected);
    button.classList.toggle('secondary',!selected);
  }
}

function renderSavedBracket(){
  const target=main.querySelector('#sheet-playoff');
  if(!target)return;
  const scroll=target.querySelector('.bracket-scroll')?.scrollLeft||0;
  const focused=document.activeElement.closest('button[data-game]')?.dataset;
  target.innerHTML=playoffBracket(Boolean(state.sheet)&&!sheetsLocked());
  positionBracket();
  const bracket=target.querySelector('.bracket-scroll');
  if(bracket)bracket.scrollLeft=scroll;
  if(focused)focusPick(focused,target);
}

function focusPick(pick,root=main){
  [...root.querySelectorAll('button[data-game="'+CSS.escape(pick.game)+'"]')]
    .find(button=>button.dataset.side===pick.side&&button.dataset.kind===pick.kind&&button.dataset.team===pick.team)
    ?.focus({preventScroll:true});
}

function queuePick(button){
  if(busy&&!savingPicks)return;
  const {game,side,team,kind}=button.dataset;
  if(!state.sheet)return;
  const matchup=state.games.find(entry=>entry.id===game);
  const line=kind==='total'?matchup?.total_line:matchup?.home_spread;
  const pick={game,side,team,kind,line,sheet:state.sheet.id};
  if(button.getAttribute('aria-pressed')==='true')return;
  pickQueue.push(pick);
  pickRefresh?.abort();
  paintPick(pick);
  showPickStatus('saving',pickQueue.length===1?'Saving pick…':'Saving '+pickQueue.length+' picks…');
  if(!savingPicks)savePickQueue();
}

async function savePickQueue(){
  savingPicks=busy=true;
  let saved=0,error='';
  try{
    do{
      while(pickQueue.length){
        const pick=pickQueue[0];
        try{
          const response=await fetch('/api/pick',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pick)});
          const data=await response.json();
          if(!response.ok)throw Error(data.error||'Try selecting it again.');
          if(data.bracketPicks){
            const bracketIds=new Set(state.games.filter(game=>game.section===playoffSection).map(game=>game.id));
            state.picks=state.picks.filter(entry=>!bracketIds.has(entry.game)).concat(data.bracketPicks);
            renderSavedBracket();
          }else{
            const key=pick.kind==='total'?'totals':'picks';
            state[key]=state[key].filter(entry=>entry.game!==pick.game).concat({game:pick.game,side:pick.side});
          }
          saved++;
        }catch(failure){
          const game=state.games.find(game=>game.id===pick.game);
          error='Pick could not be confirmed'+(game?' for '+game.bowl:'')+'. '+failure.message;
        }
        pickQueue.shift();
        paintPick(pick);
        for(const pending of pickQueue)paintPick(pending);
        if(pickQueue.length)showPickStatus('saving','Saving '+pickQueue.length+(pickQueue.length===1?' pick…':' picks…'));
      }
      showPickStatus(error?'error':'saved',error||(saved===1?'✓ Pick saved':'✓ '+saved+' picks saved'));
      // Refresh counts and reconcile server state once the queued writes finish.
      pickRefresh=new AbortController();
      try{await refreshAfterPicks(pickRefresh.signal)}
      catch{if(!error&&!pickQueue.length)showPickStatus('saved','✓ Picks saved. Sheet counts will update on reload.')}
      finally{pickRefresh=null}
      for(const pending of pickQueue)paintPick(pending);
    }while(pickQueue.length);
  }finally{savingPicks=busy=false}
}

async function refreshAfterPicks(signal){
  const activeSheet=state.sheet?.id;
  const next=await loadState(activeSheet||'',signal);
  signal.throwIfAborted();
  const active=document.activeElement;
  const focused=active.closest('button[data-game]')?.dataset;
  const guess=main.querySelector('form[data-op="tiebreaker"] [name="total"]');
  const draft=guess?.value;
  const dialog=main.querySelector('dialog[open]');
  state=next;
  // An open dialog contains independent input. Keep it mounted through a pick refresh.
  if(dialog){dialog.close();dialog.remove()}
  render();
  if(dialog){
    const replacement=document.getElementById(dialog.id);
    if(replacement){replacement.replaceWith(dialog);dialog.showModal()}
  }
  if(next.sheet?.id!==activeSheet)return;
  if(guess&&draft!==guess.defaultValue){
    const current=main.querySelector('form[data-op="tiebreaker"] [name="total"]');
    if(current){
      current.value=draft;
      if(active===guess)current.focus({preventScroll:true});
    }
  }
  if(focused)focusPick(focused);
}

async function printFresh(button){
  button.disabled=true;
  status.textContent='Preparing current pick sheet…';
  try{
    await refresh();
    status.textContent='';
    if(main.querySelector('[data-action="print-paper"]'))window.print();
  }catch(error){
    status.textContent='Unable to load the latest printable sheet. Please try again.';
    button.disabled=false;
  }
}

document.addEventListener('submit',event=>{
  if(event.target.method==='dialog')return;
  if(event.target.hasAttribute('data-compare-form')){
    if(event.target.hasAttribute('data-against')||new FormData(event.target).getAll('sheet').length>=2)return;
    event.preventDefault();
    const message=event.target.querySelector('[data-compare-validation]');
    message.hidden=false;
    message.textContent='Select at least two sheets to compare.';
    return;
  }
  event.preventDefault();
  const form=event.target;
  if(form.dataset.op==='game'){saveDrafts();return}
  const data=Object.fromEntries(new FormData(form));
  const op=form.dataset.op;
  if(op==='game-details'){
    form.querySelector('[data-edit-status]').textContent='';
    const edited=gameFormData(form);
    const game=state.games.find(game=>game.id===edited.game);
    if(game&&edited.section===game.section){
      const isTotal=game.section===sections[1];
      const current=isTotal?game.total_line:game.home_spread;
      const next=isTotal?edited.total:edited.spread;
      if((isTotal||game.section===sections[2])&&current!==next){
        const affected=isTotal?'Over/Under picks for this game. Winner picks will be kept.':'spread picks for this game.';
        if(!window.confirm('Change '+game.bowl+' line from '+current+' to '+next+'? This clears all '+affected+' Players can pick again until sheets lock.'))return;
        edited.lineCorrection=true;
        edited.expectedLine=current;
      }
    }
    mutate(op,edited);
    return;
  }
  if(op==='reschedule-game'){
    mutate(op,{game:data.game,expectedKickoff:Number(data.expectedKickoff),kickoff:kickoffTimestamp(data)});
    return;
  }
  if(op==='result'){
    data.away=data.away===''?null:Number(data.away);
    data.home=data.home===''?null:Number(data.home);
  }
  if(op==='tiebreaker'){
    data.sheet=state.sheet?.id;
    data.total=form.elements.namedItem('total').valueAsNumber;
  }
  if(op==='sheet-payment'||op==='sheet-rename')data.sheet=state.sheet?.id;
  mutate(form.dataset.op,data);
});
function applyComparisonFilters(){
  const table=main.querySelector('.comparison-table');
  if(!table)return;
  const differences=main.querySelector('[data-compare-differences]').checked;
  const upcoming=main.querySelector('[data-compare-upcoming]').checked;
  const section=main.querySelector('[data-grid-section]')?.value;
  let visible=false;
  for(const body of table.tBodies){
    const filtered=Boolean(section&&body.dataset.pickSection!==section);
    let visibleRows=false;
    for(const row of body.querySelectorAll('[data-comparison-row]')){
      row.hidden=(differences&&row.hasAttribute('data-same'))||(upcoming&&row.hasAttribute('data-final'));
      visibleRows||=!row.hidden;
    }
    body.hidden=filtered||!visibleRows;
    visible||=!body.hidden;
  }
  main.querySelector('[data-no-differences]').hidden=visible;
}

document.addEventListener('change',event=>{
  if(event.target.matches('[data-compare-differences], [data-compare-upcoming], [data-grid-section]'))
    applyComparisonFilters();
  if(event.target.matches('[data-breakdown-sort]'))
    main.querySelector('[data-breakdown-list]').innerHTML=pickBreakdownRows(state.statistics.markets,event.target.value);
  if(event.target.id==='print-sheet-select'&&event.target.value)
    location.assign('/sheets/print?sheet='+encodeURIComponent(event.target.value));
  if(event.target.name==='paymentMethod')syncPayment(event.target.form);
  if(event.target.id==='sheet'){
    localStorage.setItem('activeSheet',event.target.value);
    refresh().catch(error=>status.textContent=error.message);
  }
  if(event.target.name==='section')syncDraft(event.target.form);
});
document.addEventListener('input',event=>{
  if(event.target.matches('[data-email-subject], [data-email-body]'))updateEmailLink(event.target.closest('#league-email'));
  if(event.target.name==='away'||event.target.name==='home')syncTeamNames(event.target.form);
});
document.addEventListener('click',event=>{
  const printLink=event.target.closest('[data-print-saved], [data-compare-link]');
  if(printLink&&pickQueue.length){
    event.preventDefault();
    showPickStatus('saving','Wait for picks to finish saving before opening another view.');
    return;
  }
  const button=event.target.closest('button');
  if(!button) return;
  if(button.dataset.action==='generate-update')generateEmailUpdate(button);
  if(button.dataset.action==='copy-formatted-update')copyFormattedUpdate(button);
  if(button.dataset.action==='mark-update-sent')markEmailUpdateSent(button);
  if(button.dataset.paymentSheet)
    mutate('participant-payment',{sheet:button.dataset.paymentSheet,paid:button.dataset.paid==='true'});
  if(button.dataset.removeGame&&!busy){
    const game=state.games.find(entry=>entry.id===button.dataset.removeGame);
    if(game&&window.confirm('Remove '+game.bowl+' from the lineup? This permanently removes its picks and recalculates standings.'))
      mutate('game-remove',{game:game.id});
  }
  if(button.dataset.sheetSelect&&!busy){
    localStorage.setItem('activeSheet',button.dataset.sheetSelect);
    refresh().catch(error=>status.textContent=error.message);
  }
  if(button.dataset.action==='open-new-sheet')main.querySelector('#new-sheet-dialog')?.showModal();
  if(button.dataset.deleteSheet&&!busy){
    const entry=state.sheets.find(sheet=>sheet.id===button.dataset.deleteSheet);
    const dialog=main.querySelector('#delete-sheet-dialog');
    if(entry&&dialog){
      dialog.querySelector('[name="sheet"]').value=entry.id;
      dialog.querySelector('[data-delete-sheet-name]').textContent=entry.name;
      dialog.querySelector('[data-dialog-status]').textContent='';
      dialog.showModal();
    }
  }
  if(button.dataset.action==='open-rename-sheet'&&!busy){
    const dialog=main.querySelector('#sheet-rename-dialog');
    dialog.querySelector('form').reset();
    dialog.querySelector('[data-dialog-status]').textContent='';
    dialog.showModal();
    dialog.querySelector('[name="name"]').select();
  }
  if(button.dataset.action==='open-sheet-payment')main.querySelector('#sheet-payment-dialog')?.showModal();
  if(button.dataset.action==='close-sheet-dialog')button.closest('dialog').close();
  if(button.dataset.infoGame)showTeamInfo(button.dataset.infoGame,button.dataset.infoSide);
  if(button.dataset.game)queuePick(button);
  if(button.dataset.action==='auth'){registering=!registering;render()}
  if(button.dataset.action==='logout') mutate('logout',{});
  if(['preview-cfp','sample-cfp','find-cfbd'].includes(button.dataset.action))showCfbd(button.dataset.action);
  if(button.dataset.action==='save-cfp'&&cfpPreview)mutate('cfbd/bracket',cfpPreview);
  if(button.dataset.cfbdIndex!==undefined)selectCfbdGame(Number(button.dataset.cfbdIndex));
  if(button.dataset.action==='apply-cfbd-lines')applyCfbdLines(button);
  if(button.dataset.action==='fetch-game-odds')fetchGameOdds(button);
  if(button.dataset.action==='bracket-records')mutate('cfbd/bracket-records',{year:document.querySelector('#cfbd-year').value});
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
  if(button.dataset.action==='print-paper')printFresh(button);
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
    const lineLocked=form.hasAttribute('data-line-locked');
    for(const input of fields.querySelectorAll('input, select')){
      input.disabled=!active||(lineLocked&&input.tagName==='SELECT');
      input.required=active&&!lineLocked;
      if(input.tagName==='INPUT')input.readOnly=lineLocked;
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
function gameFormData(form){
  const data=Object.fromEntries(new FormData(form));
  const game=data.game?state.games.find(game=>game.id===data.game):null;
  const stored=easternKickoff(game?.kickoff);
  data.section=path==='/admin/bracket'?playoffSection:form.querySelector('[name="section"]:checked')?.value;
  data.kickoff=game&&(!data.timeZone||(data.timeZone==='America/New_York'&&data.gameDate===stored.date&&data.gameTime===stored.time))
    ?game.kickoff:kickoffTimestamp(data);
  data.championship=data.championship==='on';
  data.total=data.section===sections[1]?(data.total===''?null:Number(data.total)):null;
  data.spread=data.section===sections[2]?(form.hasAttribute('data-line-locked')?game.home_spread:
    (data.favorite==='home'?-1:1)*Number(data.spreadPoints)):null;
  return data;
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
      const data=gameFormData(form);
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
let cfbdGames=null,cfbdYear='',cfpPreview=null,importRevision=0,linesRevision=0;
const draftLines=new WeakMap();
async function cfbdRequest(path){
  const response=await fetch('/api/cfbd/'+path);
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'CFBD request failed.');
  return data;
}
function seasonResults(){
  if(!cfbdGames)return '';
  return cfbdGames.map((game,index)=>'<div class="import-row"><span>'+esc(game.bowl)+
        ' · '+esc(game.kickoff?localDateTime.format(game.kickoff):'Kickoff TBD')+'</span><button type="button" data-cfbd-index="'+
        index+'">Use in form</button></div>').join('')||'No bowl games were returned for that season.';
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
      cfbdYear=year;
      output.innerHTML=seasonResults();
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
        (game.kickoff?' · '+esc(localDateTime.format(game.kickoff)):'')+'</li>');
    }
    cfpPreview=data.canSave?{year,revision:data.revision,sample:data.sample}:null;
    output.innerHTML=(data.sample?'<p>2025–26 example · '+(cfpPreview?'kickoffs shifted one year for testing':'historical preview only')+'</p>':'')+
      [...rounds].map(([round,games])=>'<h3 class="gap">'+esc(round)+'</h3><ul>'+games.join('')+'</ul>').join('')+
      (!rounds.size?'<p>No bracket was returned for that season.</p>':'')+
      (cfpPreview&&data.sample?'<p>Adding this bracket puts test games on the shared schedule. The first kickoff on the full schedule still sets the sheet deadline.</p>':'')+
      (cfpPreview?'<button type="button" data-action="save-cfp">'+(data.sample?'Add test bracket':'Add bracket to schedule')+'</button>':
      rounds.size&&!data.sample?'<p>Preview only. Saving requires a complete bracket with future kickoffs.</p>':'');
  }catch(error){if(revision===importRevision)output.textContent=error.message}
}
async function selectCfbdGame(index){
  const game=cfbdGames?.[index];
  if(!game)return;
  const output=document.querySelector('#cfbd-line-status');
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
const signedOdds=value=>value>0?'+'+value:String(value);
function sameSavedMatchup(form){
  const data=gameFormData(form);
  const game=state.games.find(game=>game.id===data.game);
  return game&&data.away.trim()===game.away&&data.home.trim()===game.home&&data.kickoff===game.kickoff;
}
async function fetchGameOdds(button){
  const form=button.closest('form');
  const output=form.querySelector('[data-odds-status]');
  const options=form.querySelector('[data-odds-options]');
  const section=form.querySelector('[name="section"]:checked')?.value;
  const previewOnly=form.hasAttribute('data-line-locked')&&section!==sections[0];
  options.replaceChildren();
  if(!sameSavedMatchup(form)){
    output.textContent='Save changes to the teams or kickoff before fetching their odds.';
    return;
  }
  button.disabled=true;
  output.textContent='Looking up odds…';
  try{
    const {lines}=await cfbdRequest('game-odds?game='+encodeURIComponent(form.elements.game.value));
    if(!lines.length){
      output.textContent='CFBD returned no odds for a unique matchup at this kickoff.'+
        (previewOnly?'':' You can enter a line manually.');
      return;
    }
    draftLines.set(form,lines);
    const team=side=>form.elements.namedItem(side).value;
    const describe=line=>[
      line.spread===0?'Pick’em':line.spread!=null?(line.spread<0?team('home'):team('away'))+' −'+Math.abs(line.spread):'',
      line.overUnder!=null?'Total '+line.overUnder:'',
      ...['away','home'].map(side=>line[side+'Moneyline']==null?'':team(side)+' '+signedOdds(line[side+'Moneyline']))
    ].filter(Boolean).join(' · ');
    if(previewOnly){
      options.innerHTML='<ul>'+lines.map(line=>'<li><strong>'+esc(line.provider)+'</strong> · '+
        esc(describe(line))+'</li>').join('')+'</ul>';
      output.textContent='Odds shown for reference. This game’s scoring line is locked.';
      return;
    }
    options.innerHTML='<label>Odds provider<select name="cfbdProvider">'+lines.map((line,index)=>
      '<option value="'+index+'">'+esc(line.provider+' · '+describe(line))+'</option>').join('')+
      '</select></label><button type="button" data-action="apply-cfbd-lines">Apply odds to game</button>';
    output.textContent='Choose a provider, then apply its odds to the selected section.';
  }catch(error){output.textContent=error.message}
  finally{button.disabled=false}
}
function applyCfbdLines(button){
  const draft=button.closest('form');
  const lines=draftLines.get(draft)?.[Number(draft.elements.namedItem('cfbdProvider').value)];
  if(!lines)return;
  const editing=draft.dataset.op==='game-details';
  const output=editing?draft.querySelector('[data-odds-status]'):status;
  if(editing&&!sameSavedMatchup(draft)){
    output.textContent='Save changes to the teams or kickoff before applying odds.';
    return;
  }
  const section=draft.querySelector('[name="section"]:checked')?.value;
  const values={
    spreadPoints:lines.spread==null?null:Math.abs(lines.spread),
    total:lines.overUnder,
    awayMoneyline:lines.awayMoneyline==null?null:signedOdds(lines.awayMoneyline),
    homeMoneyline:lines.homeMoneyline==null?null:signedOdds(lines.homeMoneyline)
  };
  const fields=editing?(
    section===sections[2]?['spreadPoints']:section===sections[1]?['total']:['awayMoneyline','homeMoneyline']
  ):Object.keys(values);
  const available=fields.filter(field=>values[field]!=null);
  if(!available.length){
    output.textContent='This provider has no odds for the selected section.';
    return;
  }
  for(const field of available)draft.elements.namedItem(field).value=values[field];
  if(available.includes('spreadPoints'))draft.elements.namedItem('favorite').value=lines.spread<=0?'home':'away';
  output.textContent='Odds filled. Review the values, then save your changes.';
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
function fillGame(game){
  linesRevision++;
  const form=document.querySelector('form[data-op="game"]');
  form.querySelector('[data-cfbd-providers]')?.remove();
  for(const [field,value] of Object.entries(game)){
    if(field==='kickoff')continue;
    const input=form.elements.namedItem(field);
    if(input){input.value=value??'';input.dispatchEvent(new Event('input',{bubbles:true}));}
  }
  const kickoff=easternKickoff(game.kickoff);
  form.elements.namedItem('gameDate').value=kickoff.date;
  form.elements.namedItem('gameTime').value=kickoff.time;
  form.elements.namedItem('timeZone').value='America/New_York';
  form.scrollIntoView({behavior:'smooth'});
  return form;
}
if(path==='/admin'||path==='/admin/bracket'){
  const observer=new MutationObserver(()=>main.querySelectorAll('.draft-form').forEach(syncDraft));
  observer.observe(main,{childList:true,subtree:true});
}
document.querySelector('footer').innerHTML+=' · <a href="/admin">Commissioner</a>';
const helpDialog=document.querySelector('#help-dialog');
document.querySelector('#open-help').addEventListener('click',()=>helpDialog.showModal());
if(!printRoute&&!path.startsWith('/admin')){
  const welcomeDialog=document.querySelector('#welcome-dialog');
  const welcomeKey='bowl-board-welcome-seen';
  try{
    if(!localStorage.getItem(welcomeKey)){
      welcomeDialog.addEventListener('close',()=>localStorage.setItem(welcomeKey,'1'),{once:true});
      welcomeDialog.showModal();
    }
  }catch{
    // Help remains available if browser storage is blocked.
  }
}
refresh().catch(error=>main.textContent=error.message);
if(path==='/upcoming'){
  setInterval(async()=>{
    if(document.hidden||!state)return;
    const id=localStorage.getItem('activeSheet')||'';
    try{
      const updated=await loadState(id);
      if((localStorage.getItem('activeSheet')||'')!==id)return;
      const sections=main.querySelector('#game-status-sections');
      if(!sections)return;
      state=updated;
      const content=document.createElement('template');
      content.innerHTML=upcomingPage();
      sections.replaceWith(content.content.querySelector('#game-status-sections'));
    }catch{
      // Keep the last score and its timestamp if the refresh fails.
    }
  },60000);
}
