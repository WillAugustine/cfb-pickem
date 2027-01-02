declare const assets: Record<string,string>;
type Statement={bind(...values:unknown[]):Statement,first():Promise<any>,all():Promise<{results:any[]}>,run():Promise<{meta:{changes:number}}>};
type Env={DB:{prepare(sql:string):Statement,batch(queries:Statement[]):Promise<{meta:{changes:number}}[]>},ENABLE_TEST_BRACKET?:boolean,ADMIN_SETUP_KEY?:string,SPORTS_API_KEY?:string,CFBD_API_KEY?:string,PAYMENT_MAIL_ADDRESS?:string,PAYMENT_VENMO_LAST4?:string};
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
const random=()=>crypto.randomUUID();
const json=(data:unknown,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...extra}});
function fail(message:string,status=400):never{throw new Response(message,{status})}
const clean=(value:unknown,max=80)=>typeof value==='string' && value.trim().length<=max?value.trim():'';
type RecordLine={wins:number,losses:number,ties:number};
type TeamRecord={team:string,conference:string,classification:string,total:RecordLine,conferenceGames:RecordLine};
const schoolKey=(name:string)=>name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const bowlSections=['Money Line','Over/Under','Spreads'];
function moneylineValue(value:unknown){
  return (typeof value==='number'||typeof value==='string')&&/^[+-]?\d+$/.test(String(value))&&
    Number.isSafeInteger(Number(value))&&Math.abs(Number(value))>=100?Number(value):null;
}
function importTeam(team:any, records:TeamRecord[]){
  const fullName=clean(team?.name);
  const school=clean(team?.school)||clean(team?.location);
  const name=schoolKey(school||fullName);
  const record=records.find(entry=>schoolKey(entry.team)===name)||
    records.find(entry=>name.startsWith(schoolKey(entry.team)+' '));
  return {name:record?.team||school||(fullName.endsWith(' '+clean(team?.mascot))?
    fullName.slice(0,-clean(team.mascot).length-1):fullName),
    conference:record?.conference||'',record:recordText(record?.total),conferenceRecord:recordText(record?.conferenceGames)};
}
const leaguePickRows=`WITH entries AS (
      SELECT sheet,game,side,team,'team' AS kind FROM sheet_picks
      UNION ALL SELECT sheet,game,side,NULL,'total' FROM total_picks
    )
    SELECT e.*,s.name,u.name AS owner,s.paid_at IS NOT NULL AND s.payment_method IS NOT 'fun' AS eligible,
      s.payment_method='fun' AS for_fun,guess.winning+guess.losing AS guess_total,
      final.away_score+final.home_score AS actual_total
    FROM entries e JOIN sheets s ON s.id=e.sheet JOIN users u ON u.id=s.uid
    LEFT JOIN score_guesses guess ON guess.sheet=s.id
    LEFT JOIN games final ON final.id=guess.game AND final.championship=1
    WHERE ? OR s.uid=?`;
async function hash(password:string,salt:string){
  const enc=new TextEncoder();
  const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256))
}
export default {
 async scheduled(event:{scheduledTime:number},env:Env){
  await syncGameScores(env,event.scheduledTime);
 },
 async fetch(request:Request,env:Env){
 try {
  const url=new URL(request.url),path=url.pathname;
  if(!path.startsWith('/api/')){
    if(path==='/groups'||path==='/create')return Response.redirect(new URL('/sheets',url),302);
    const key=['/','/login','/sheets','/sheets/print','/sheets/compare','/standings','/admin','/admin/bracket','/admin/participants','/upcoming'].includes(path)?'/':path;
    if(!Object.hasOwn(assets,key))return new Response('Page not found',{status:404});
    if(key==='/fonts/Graduate-Regular.ttf'){
      const bytes=Uint8Array.from(atob(assets[key]),char=>char.charCodeAt(0));
      return new Response(bytes,{headers:{'Content-Type':'font/ttf','Cache-Control':'public, max-age=86400'}});
    }
    if(key==='/fonts/OFL.txt')return new Response(assets[key],{headers:{'Content-Type':'text/plain; charset=utf-8'}});
    if(key==='/favicon.svg')return new Response(assets[key],{headers:{'Content-Type':'image/svg+xml','X-Content-Type-Options':'nosniff'}});
    return new Response(assets[key],{headers:{'Content-Type':key==='/'?'text/html; charset=utf-8':key.endsWith('css')?'text/css':'text/javascript','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'"}})
  }
  const query=(sql:string,...args:unknown[])=>env.DB.prepare(sql).bind(...args);
  const kickoffs='SELECT kickoff FROM games UNION ALL SELECT kickoff FROM removed_kickoffs';
  const now=Date.now(),token=(request.headers.get('Cookie')||'').match(/(?:^|; *)session=([a-f0-9-]+)/)?.[1]||'';
  const user=await query('SELECT u.id,u.name,u.admin FROM sessions s JOIN users u ON u.id=s.uid WHERE s.token=? AND s.expires>?',token,now).first();
  if(path==='/api/participants'&&request.method==='GET'){
    if(!user?.admin)fail('Admin access required.',403);
    const rows=await query(`SELECT u.name AS username,u.full_name,u.email,s.id,s.name,s.payment_method,
      s.payment_other,s.estimated_mail_date,s.paid_at FROM users u LEFT JOIN sheets s ON s.uid=u.id
      ORDER BY COALESCE(u.full_name,u.name) COLLATE NOCASE,u.id,s.name COLLATE NOCASE,s.id`).all();
    return json({participants:rows.results});
  }
  if(path==='/api/statistics'&&request.method==='GET'){
    if(!user)fail('Sign in to see league statistics.',401);
    const deadline=await query(`SELECT MIN(kickoff) AS kickoff FROM (${kickoffs})`).first();
    if(deadline?.kickoff==null||now<deadline.kickoff)fail('Statistics open when all sheets lock.',403);
    const [schedule,picks,ownSheets]=await Promise.all([
      query('SELECT * FROM games ORDER BY kickoff,id').all(),
      query(leaguePickRows,1,user.id).all(),
      query('SELECT id,name FROM sheets WHERE uid=? ORDER BY name COLLATE NOCASE,id',user.id).all()
    ]);
    const games=schedule.results;
    const slots=bracketSlots(games);
    const ranks=rankSheets(games,picks.results,slots);
    const ranked=ranks[0];
    const {orderedMarkets,gradedBySheet}=leaguePickHighlights(games,picks.results,slots);
    const markets=orderedMarkets.map(({firstCorrect,...market})=>market);
    const bySheet=new Map(ranks.map(entry=>[entry.id,entry]));
    const personal=ownSheets.results.map(sheet=>{
      const entry=bySheet.get(sheet.id);
      return {id:sheet.id,name:sheet.name,rank:entry?.rank??null,points:entry?.points??0,remaining:entry?.remaining??0,
        behind:Math.max(0,(ranked?.points??0)-(entry?.points??0)),
        accuracy:gradedBySheet.get(sheet.id)??{correct:0,total:0},
        unique:orderedMarkets.filter(market=>market.picks>1&&market.correct===1&&market.firstCorrect?.sheet===sheet.id)
          .map(market=>({name:market.name,detail:market.detail,choice:market.firstCorrect!.choice}))
      };
    });
    const championship=games.find(game=>game.championship);
    const champions=new Map<string,number>();
    if(championship)for(const pick of picks.results){
      if(pick.game!==championship.id||pick.kind!=='team'||!pick.team)continue;
      champions.set(pick.team,(champions.get(pick.team)||0)+1);
    }
    const forecast=new Map(ranks.filter(entry=>entry.eligible).map(({id,name,points,remaining,eligible})=>
      [id,{id,name,points,remaining,eligible,guess:null as number|null,picks:[] as
        {game:string,side:string,kind:string,team:string|null}[]}]));
    for(const pick of picks.results){
      const entry=forecast.get(pick.sheet);
      if(!entry)continue;
      entry.guess=pick.guess_total;
      entry.picks.push({game:pick.game,side:pick.side,kind:pick.kind,team:pick.team});
    }
    return json({
      finished:games.filter(game=>game.winner).length,scheduled:games.length,
      sheets:ranks.length,markets,personal,forecast:[...forecast.values()],biggestLoser:biggestLosers(ranks,gradedBySheet),
      leaders:ranked?.points?ranks.filter(entry=>entry.rank===ranked.rank).map(entry=>({name:entry.name,points:entry.points})):[],
      champions:[...champions].map(([team,count])=>({team,count,
        status:championship.winner?(slots.get(championship.id)![championship.winner as 'away'|'home'].actual===team?'Champion':'Eliminated'):
          playoffPickAlive(championship,team,slots)?'In contention':'Eliminated'
      })).sort((a,b)=>b.count-a.count||a.team.localeCompare(b.team))
    });
  }
  if(path==='/api/league-update'&&request.method==='GET'){
    if(!user?.admin)fail('Admin access required.',403);
    const [schedule,league,last,previousLock,contacts]=await Promise.all([
      query('SELECT * FROM games ORDER BY kickoff,id').all(),
      query(`SELECT COUNT(*) AS sheets,COUNT(DISTINCT uid) AS participants,
        COUNT(CASE WHEN paid_at IS NOT NULL AND payment_method IS NOT 'fun' THEN 1 END) AS paid FROM sheets`).first(),
      query('SELECT sent_at,results FROM league_email_updates WHERE id=1').first(),
      query(`SELECT MIN(kickoff) AS kickoff FROM (${kickoffs})`).first(),
      query(`SELECT u.email FROM users u WHERE u.email IS NOT NULL AND EXISTS (
        SELECT 1 FROM sheets s WHERE s.uid=u.id AND (
          EXISTS (SELECT 1 FROM sheet_picks p WHERE p.sheet=s.id) OR
          EXISTS (SELECT 1 FROM total_picks p WHERE p.sheet=s.id)
        )
      ) ORDER BY u.name COLLATE NOCASE,u.id`).all()
    ]);
    const games=schedule.results;
    const released=previousLock?.kickoff!=null&&now>=previousLock.kickoff;
    const slots=bracketSlots(games);
    const finals=released?games.filter(game=>game.winner):[];
    const signature=(game:any)=>JSON.stringify([game.id,game.winner,game.away_score,game.home_score]);
    const prior=new Set(last?JSON.parse(last.results):[]);
    const changed=finals.filter(game=>!prior.has(signature(game)));
    const rows=released?(await query(leaguePickRows,1,user.id).all()).results:[];
    const ranks=rankSheets(games,rows,slots);
    const eligible=ranks.filter(entry=>entry.eligible);
    const leaderboard=eligible.length?eligible:ranks;
    const leaders=leaderboard.filter(entry=>entry.rank===leaderboard[0]?.rank);
    const {orderedMarkets,pointsBySheet,gradedBySheet}=leaguePickHighlights(changed,rows,slots);
    const emailMarket=(market:typeof orderedMarkets[number]|undefined)=>
      market&&{name:market.name,detail:market.detail,correct:market.correct,picks:market.picks};
    const best=Math.max(0,...pointsBySheet.values());
    const topRecent=best?ranks.filter(entry=>pointsBySheet.get(entry.id)===best).map(entry=>entry.name):[];
    const next=games.find(game=>!game.winner&&game.kickoff>now);
    const recipients=new Map<string,string>();
    for(const contact of contacts.results){
      const email=contact.email.trim();
      if(/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email))recipients.set(email.toLowerCase(),email);
    }
    return json({league,recipients:[...recipients.values()],released,deadline:previousLock?.kickoff??null,lastSent:last?.sent_at??null,
      season:seasonForDay(new Date(games[0]?.kickoff??now).toISOString().slice(0,10)),
      snapshot:finals.map(signature),finished:games.length>0&&finals.length===games.length,
      leaders:leaders.map(entry=>({name:entry.name,points:entry.points})),eligible:Boolean(eligible.length),
      changed:changed.map(game=>({name:game.bowl,away:slots.get(game.id)?.away.actual,home:slots.get(game.id)?.home.actual,
        awayScore:game.away_score,homeScore:game.home_score,winner:game.winner})),
      safest:emailMarket(orderedMarkets[0]),upset:orderedMarkets.length>1?emailMarket(orderedMarkets.at(-1)):null,
      topRecent,best,biggestLoser:biggestLosers(ranks,gradedBySheet),next:next?{name:next.bowl,kickoff:next.kickoff}:null});
  }
  if(path==='/api/bracket-team'&&request.method==='GET'){
    if(!user)fail('Sign in to view team stats.',401);
    const side=url.searchParams.get('side');
    if(side!=='away'&&side!=='home')fail('Choose a bracket team.');
    const game=await query('SELECT * FROM games WHERE id=? AND section=?',
      clean(url.searchParams.get('game')),playoffSection).first();
    if(!game||game[side+'_source']||!game[side]||game.bowl.startsWith('[Test] '))return json({stats:null});
    const season=seasonForDay(new Date(game.kickoff).toISOString().slice(0,10));
    const profile=await query('SELECT stats FROM bracket_team_stats WHERE season=? AND school_key=?',
      season,schoolKey(game[side])).first();
    return json({season,stats:profile?JSON.parse(profile.stats):null});
  }
  if(request.method==='GET'&&path.startsWith('/api/cfbd/')){
    if(!user?.admin)fail('Admin access required.',403);
    const key=env.CFBD_API_KEY;
    if(path==='/api/cfbd/bracket'){
      const season=cfbdSeason(url.searchParams.get('year'));
      const sample=url.searchParams.get('sample')==='1';
      const games=sample?historicalBracket(env.ENABLE_TEST_BRACKET):cfbdBracket(await cfbdGet(key,'/playoffs/cfp?year='+season));
      const revision=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(games))));
      return json({games,revision,sample,canSave:!!orderBracket(games,now)});
    }
    if(path==='/api/cfbd/lines'){
      const id=url.searchParams.get('id')||'';
      if(!/^\d{1,15}$/.test(id))fail('Select a CFBD game.');
      const rows=await cfbdGet(key,'/lines?gameId='+id);
      return json({lines:Array.isArray(rows)?rows.find(row=>String(row.id)===id)?.lines||[]:[]});
    }
    if(path==='/api/cfbd/game-odds'){
      const game=await query('SELECT away,home,kickoff FROM games WHERE id=? AND section<>?',
        clean(url.searchParams.get('game')),playoffSection).first();
      if(!game)fail('Choose a saved bowl game.',404);
      const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(game.kickoff);
      const season=seasonForDay(day);
      const rows=await cfbdGet(key,'/lines?year='+season+'&seasonType=postseason');
      return json({lines:cfbdOdds(rows,game)});
    }
    if(path==='/api/cfbd/games'){
      const season=cfbdSeason(url.searchParams.get('year'));
      const [schedule,rankings,records]=await Promise.all([
        cfbdGet(key,'/games?year='+season+'&seasonType=postseason&classification=fbs'),
        cfbdGet(key,'/rankings?year='+season+'&poll=cfp&latest=true').catch(()=>[]),
        cfbdGet(key,'/records?year='+season).catch(()=>[])
      ]);
      const byTeam=new Map((Array.isArray(records)?records:[]).map(record=>[record.teamId,record]));
      const seasonRecord=(id:number,key:'total'|'conferenceGames')=>{
        const record=byTeam.get(id)?.[key];
        return record?[record.wins,record.losses,...(record.ties?[record.ties]:[])].join('-'):'';
      };
      const ranks=new Map((Array.isArray(rankings)?rankings:[]).flatMap(snapshot=>snapshot.polls||[])
        .flatMap(poll=>poll.ranks||[]).map(rank=>[rank.teamId,rank.rank]));
      const games=(Array.isArray(schedule)?schedule:[]).filter(game=>!game.playoff&&game.homeTeam&&game.awayTeam)
        .map(game=>({
          id:game.id,bowl:clean(game.notes)||game.awayTeam+' vs '+game.homeTeam,
          away:game.awayTeam,home:game.homeTeam,kickoff:game.startTimeTBD?null:Date.parse(game.startDate),
          location:game.venue,awayConference:game.awayConference,homeConference:game.homeConference,
          awayRecord:seasonRecord(game.awayId,'total'),homeRecord:seasonRecord(game.homeId,'total'),
          awayConferenceRecord:seasonRecord(game.awayId,'conferenceGames'),homeConferenceRecord:seasonRecord(game.homeId,'conferenceGames'),
          awayRank:ranks.get(game.awayId),homeRank:ranks.get(game.homeId)
        }));
      return json({games});
    }
    if(path==='/api/cfbd/final'){
      const games=(await query('SELECT * FROM games').all()).results;
      const game=games.find(g=>g.id===clean(url.searchParams.get('game')));
      if(!game||game.kickoff>now)fail('Choose a game that has kicked off.');
      const slots=bracketSlots(games).get(game.id)!;
      if(!slots.away.actual||!slots.home.actual)fail('Resolve both playoff slots first.');
      const day=new Date(game.kickoff).toISOString().slice(0,10);
      const rows=postseasonScores(await cfbdGet(key,'/games?year='+seasonForDay(day)+'&seasonType=postseason'));
      const result=matchScore(game,slots,rows.filter(row=>finalScore(row)),12);
      const score=finalScore(result);
      if(!score)fail('No unique CFBD final found for those schools and kickoff.',404);
      return json({id:result?.id,...score});
    }
  }
  if(path==='/api/import-games' && request.method==='GET'){
    if(!user?.admin)fail('Admin access required.',403);
    if(!env.SPORTS_API_KEY)fail('Configure SPORTS_API_KEY on the server to search college football games.',503);
    const day=url.searchParams.get('date')||'';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day))fail('Choose a date.');
    let response:Response;
    try{
      response=await fetch('https://www.realtimesportsapi.com/api/v1/sports/football/leagues/college-football/events?date='+day+'&limit=100',
        {headers:{Authorization:'Bearer '+env.SPORTS_API_KEY},signal:AbortSignal.timeout(10000)});
    }catch{fail('Sports schedule is temporarily unavailable.',502)}
    if(!response.ok)fail('Sports schedule returned '+response.status+'. Check the API plan or try another date.',502);
    const payload=await response.json();
    const events=Array.isArray(payload.data)?payload.data:[];
    const records:TeamRecord[]=[];
    let recordsNotice='';
    if(events.length){
      if(!env.CFBD_API_KEY)recordsNotice='Set CFBD_API_KEY on the server to fill school names and records.';
      else try{
        const month=Number(day.slice(5,7));
        const season=Number(day.slice(0,4))-(month<=2?1:0);
        const reply=await fetch('https://api.collegefootballdata.com/records?year='+season,
          {headers:{Authorization:'Bearer '+env.CFBD_API_KEY},signal:AbortSignal.timeout(5000)});
        if(!reply.ok)throw Error('CFBD records unavailable');
        const rows=await reply.json();
        if(!Array.isArray(rows))throw Error('Unexpected CFBD response');
        records.push(...rows.filter(row=>typeof row?.team==='string'&&schoolKey(row.team))
          .sort((a,b)=>schoolKey(b.team).length-schoolKey(a.team).length));
      }catch{recordsNotice='CFBD records are unavailable. Review the team names and enter records manually.'}
    }
    return json({recordsNotice,games:events.map((event:any)=>{
      const away=importTeam(event.awayTeam,records),home=importTeam(event.homeTeam,records);
      return {
      bowl:clean(event.name,80),away:away.name,home:home.name,
      awayConference:away.conference,awayRecord:away.record,awayConferenceRecord:away.conferenceRecord,
      homeConference:home.conference,homeRecord:home.record,homeConferenceRecord:home.conferenceRecord,
      kickoff:Date.parse(event.date||event.startTime||event.startDate||''),
      location:[event.venue?.name,event.venue?.city,event.venue?.state].filter(Boolean).join(', ')
    }}).filter((game:any)=>game.away&&game.home&&Number.isFinite(game.kickoff))});
  }
  if(request.method==='GET'&&path==='/api/sheet-comparison'){
    if(!user)fail('Sign in to compare sheets.',401);
    const deadline=await query(`SELECT MIN(kickoff) AS kickoff FROM (${kickoffs})`).first();
    const released=deadline?.kickoff!=null&&now>=deadline.kickoff;
    const {results:sheets}=await query(`SELECT s.id,s.name,u.name AS owner,s.uid=? AS is_mine
      FROM sheets s JOIN users u ON u.id=s.uid
      WHERE ? OR s.uid=? ORDER BY is_mine DESC,s.name COLLATE NOCASE,u.name,s.id`,user.id,Number(released),user.id).all();
    const grid=url.searchParams.get('all')==='1';
    if(grid&&!released)fail('The picks grid opens when all sheets lock.',403);
    const requested=grid?sheets.map(sheet=>sheet.id):[...new Set(url.searchParams.getAll('sheet'))];
    const available=new Map(sheets.map(sheet=>[sheet.id,sheet]));
    const selected=requested.map(id=>available.get(id)).filter(Boolean);
    const entries=selected.map(sheet=>({...sheet,
      picks:[] as {game:string,side:string,team:string|null,outcome?:string|null}[],
      totals:[] as {game:string,side:string,outcome?:string|null}[],guess:null as number|null
    }));
    if(entries.length){
      const ids=JSON.stringify(entries.map(sheet=>sheet.id));
      const [teamPicks,totalPicks,guesses]=await Promise.all([
        query('SELECT sheet,game,side,team FROM sheet_picks WHERE sheet IN (SELECT value FROM json_each(?))',ids).all(),
        query('SELECT sheet,game,side FROM total_picks WHERE sheet IN (SELECT value FROM json_each(?))',ids).all(),
        query('SELECT sheet,winning+losing AS total FROM score_guesses WHERE sheet IN (SELECT value FROM json_each(?))',ids).all()
      ]);
      const byId=new Map(entries.map(sheet=>[sheet.id,sheet]));
      const games=grid?(await query('SELECT * FROM games').all()).results:[];
      const byGame=new Map(games.map(game=>[game.id,game]));
      const slots=bracketSlots(games);
      for(const {sheet,...pick} of teamPicks.results){
        if(grid)pick.outcome=comparisonOutcome(byGame.get(pick.game),{...pick,kind:'team'},slots);
        byId.get(sheet)!.picks.push(pick);
      }
      for(const {sheet,...pick} of totalPicks.results){
        if(grid)pick.outcome=comparisonOutcome(byGame.get(pick.game),{...pick,kind:'total'},slots);
        byId.get(sheet)!.totals.push(pick);
      }
      for(const guess of guesses.results)byId.get(guess.sheet)!.guess=guess.total;
    }
    return json({sheets,entries,released,unavailable:selected.length!==requested.length});
  }
  if(request.method==='GET' && path==='/api/state'){
    const deadline=await query(`SELECT MIN(kickoff) AS kickoff FROM (${kickoffs})`).first();
    const standingsReleased=deadline?.kickoff!=null&&now>=deadline.kickoff;
    const games=(await query('SELECT * FROM games ORDER BY kickoff,id').all()).results;
    const sheets=user?(await query(`SELECT s.*,
      (SELECT COUNT(*) FROM sheet_picks p JOIN games g ON g.id=p.game WHERE p.sheet=s.id) +
      (SELECT COUNT(*) FROM total_picks p JOIN games g ON g.id=p.game WHERE p.sheet=s.id AND g.total_line IS NOT NULL) AS picks_saved,
      EXISTS(SELECT 1 FROM score_guesses q JOIN games g ON g.id=q.game WHERE q.sheet=s.id AND g.championship=1) AS has_tiebreaker
      FROM sheets s WHERE uid=? ORDER BY name,id`,user.id).all()).results:[];
    const sheet=sheets.find(entry=>entry.id===url.searchParams.get('sheet'))||sheets[0];
    const picks=sheet?(await query('SELECT game,side,team FROM sheet_picks WHERE sheet=?',sheet.id).all()).results:[];
    const totals=sheet?(await query('SELECT game,side FROM total_picks WHERE sheet=?',sheet.id).all()).results:[];
    const guess=sheet?await query('SELECT game,winning+losing AS total FROM score_guesses WHERE sheet=?',sheet.id).first():null;
    const rows=user?(await query(leaguePickRows,Number(standingsReleased||Boolean(user.admin)),user.id).all()).results:[];
    const slots=bracketSlots(games);
    const payment=user?{venmo:'@WillAugustine64',last4:env.PAYMENT_VENMO_LAST4||'',address:env.PAYMENT_MAIL_ADDRESS||''}:null;
    const ranks=rankSheets(games,rows,slots);
    let potPosition=0, potRank=0, previousRank=0;
    const standings=standingsReleased?ranks.map(entry=>{
      if(entry.eligible){
        potPosition++;
        if(entry.rank!==previousRank)potRank=potPosition;
        previousRank=entry.rank;
      }
      return {...entry,potRank:entry.eligible?potRank:null};
    }):[];
    const league=await query(`SELECT COUNT(DISTINCT uid) AS participants,
      COUNT(CASE WHEN paid_at IS NOT NULL AND payment_method IS NOT 'fun' THEN 1 END) AS paid FROM sheets`).first();
    const rankBySheet=new Map(ranks.map(entry=>[entry.id,entry]));
    for(const own of sheets){
      const standings=rankBySheet.get(own.id);
      own.points=standings?.points??0;
      own.remaining=standings?.remaining??0;
      own.rank=standingsReleased?standings?.rank??null:null;
    }
    let printSheets;
    if(user&&url.searchParams.get('print')==='all'){
      const [allPicks,allTotals,allGuesses]=await Promise.all([
        query('SELECT p.sheet,p.game,p.side,p.team FROM sheet_picks p JOIN sheets s ON s.id=p.sheet WHERE s.uid=?',user.id).all(),
        query('SELECT p.sheet,p.game,p.side FROM total_picks p JOIN sheets s ON s.id=p.sheet WHERE s.uid=?',user.id).all(),
        query('SELECT p.sheet,p.winning+p.losing AS total FROM score_guesses p JOIN sheets s ON s.id=p.sheet WHERE s.uid=?',user.id).all()
      ]);
      printSheets=sheets.map(entry=>({sheet:entry,picks:allPicks.results.filter(pick=>pick.sheet===entry.id),
        totals:allTotals.results.filter(pick=>pick.sheet===entry.id),guess:allGuesses.results.find(pick=>pick.sheet===entry.id)}));
    }
    const pickedGames=user?.admin?new Set(rows.map(row=>row.game)):null;
    const gameEdits=pickedGames?Object.fromEntries(games.map(game=>[game.id,
      game.section!==playoffSection&&game.kickoff>now&&!game.winner&&!pickedGames.has(game.id)])):undefined;
    let liveScores;
    if(url.searchParams.get('live')==='1'){
      const live=await query(`SELECT live.game,live.updated_at,live.snapshot FROM game_live_scores live
        JOIN games ON games.id=live.game WHERE games.winner IS NULL AND live.updated_at>?`,now-15*60000).all();
      liveScores=Object.fromEntries(live.results.map(row=>[row.game,{...JSON.parse(row.snapshot),updatedAt:row.updated_at}]));
    }
    return json({user,sheets,sheet,games,gameEdits,liveScores,picks,totals,guess,payment,sheetDeadline:deadline?.kickoff??null,
      slots:Object.fromEntries(slots),ranks:standings,standingsReleased,paidEntries:league?.paid??0,participants:league?.participants??0,printSheets,now})
  }
  if(request.method!=='POST')return json({error:'Unknown endpoint'},404);
  if(request.headers.get('Origin')!==url.origin || !request.headers.get('content-type')?.startsWith('application/json'))fail('Request origin rejected',403);
  const raw=await request.text();if(raw.length>8192)fail('Request too large',413);
  const b=JSON.parse(raw),name=clean(b.name,40);
  const cookie=(value:string,age:number)=>'session='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+age+(url.protocol==='https:'?'; Secure':'');
  if(path==='/api/register'||path==='/api/login'){
    if(!name || typeof b.password!=='string'||!b.password)fail('Enter your username and password.');
    let uid;
    if(path.endsWith('/register')){
      if(name.length<2)fail('Use a username of 2–40 characters.');
      if(b.password!==b.confirmPassword)fail('Passwords must match.');
      const fullName=clean(b.fullName,120),email=clean(b.email,254);
      if(fullName.length<2)fail('Enter your full name.');
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail('Enter a valid email address.');
      uid=random();const salt=random();
      const result=await query('INSERT OR IGNORE INTO users(id,name,salt,hash,full_name,email) VALUES(?,?,?,?,?,?)',
        uid,name,salt,await hash(b.password,salt),fullName,email).run();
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
  const sheetOpen=`NOT EXISTS (SELECT 1 FROM (${kickoffs}) WHERE kickoff<=?)`;
  if(path==='/api/sheet-rename'){
    if(!name)fail('Enter a sheet name of up to 40 characters.');
    const id=clean(b.sheet);
    const result=await query('UPDATE sheets SET name=? WHERE id=? AND uid=?',name,id,user.id).run();
    if(!result.meta.changes)fail('Sheet not found.',404);
    return json({sheet:id});
  }
  if(path==='/api/sheet-delete'){
    const id=clean(b.sheet);
    const owned=await query('SELECT id FROM sheets WHERE id=? AND uid=?',id,user.id).first();
    if(!owned)fail('Sheet not found.',404);
    const cutoff=Date.now();
    const eligible=`SELECT id FROM sheets WHERE id=? AND uid=? AND ${sheetOpen}`;
    const results=await env.DB.batch([
      ...['sheet_picks','total_picks','score_guesses'].map(table=>
        query(`DELETE FROM ${table} WHERE sheet IN (${eligible})`,id,user.id,cutoff)),
      query(`DELETE FROM sheets WHERE id IN (${eligible})`,id,user.id,cutoff)
    ]);
    if(!results[3].meta.changes)fail('This sheet is no longer available to delete.',409);
    return json({ok:true});
  }
  if(['/api/sheet','/api/pick','/api/tiebreaker'].includes(path)
    && await query(`SELECT 1 FROM (${kickoffs}) WHERE kickoff<=? LIMIT 1`,Date.now()).first())
    fail('All sheets locked at the first kickoff.',409);
  if(path==='/api/sheet'||path==='/api/sheet-payment'){
    const method=b.paymentMethod||null;
    if(method!==null&&!['fun','venmo','check','cash','other'].includes(method))fail('Select a valid payment method.');
    const other=method==='other'?clean(b.paymentOther,80):null;
    if(method==='other'&&!other)fail('Describe the other payment method in 80 characters or fewer.');
    const date=['check','cash'].includes(method)&&b.estimatedMailDate?b.estimatedMailDate:null;
    if(date!==null){
      if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))fail('Enter a valid estimated mail date.');
      const timestamp=Date.parse(date);
      if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==date)fail('Enter a valid estimated mail date.');
    }
    if(path==='/api/sheet-payment'){
      const result=await query(`UPDATE sheets SET payment_method=?,payment_other=?,estimated_mail_date=?,
        paid_at=CASE WHEN ?='fun' THEN NULL ELSE paid_at END WHERE id=? AND uid=?`,
        method,other,date,method,clean(b.sheet),user.id).run();
      if(!result.meta.changes)fail('Sheet not found.',404);
      return json({ok:true});
    }
    if(!name)fail('Enter a sheet name of up to 40 characters.');
    const id=random();
    const created=await query(`INSERT INTO sheets (id,uid,name,payment_method,payment_other,estimated_mail_date)
      SELECT ?,?,?,?,?,? WHERE ${sheetOpen}`,id,user.id,name,method,other,date,Date.now()).run();
    if(!created.meta.changes)fail('All sheets locked at the first kickoff.',409);
    return json({sheet:id});
  }
  if(path==='/api/pick'){
    const gameId=clean(b.game),sheetId=clean(b.sheet);
    const ownedSheet=await query('SELECT id FROM sheets WHERE id=? AND uid=?',sheetId,user.id).first();
    if(!ownedSheet)fail('Sheet not found.',404);
    if(b.kind==='total'){
      if(!['over','under'].includes(b.side))fail('Choose over or under.');
      if(!validLine(b.line)||b.line<=0)fail('Refresh the sheet to see the current total before picking.',409);
      const saved=await query(`INSERT INTO total_picks (sheet,game,side)
        SELECT s.id,g.id,? FROM sheets s JOIN games g ON g.id=?
        WHERE s.id=? AND s.uid=? AND ${sheetOpen} AND g.winner IS NULL AND g.total_line=?
        ON CONFLICT(sheet,game) DO UPDATE SET side=excluded.side`,b.side,gameId,sheetId,user.id,Date.now(),b.line).run();
      if(!saved.meta.changes)fail('The total changed or is locked. Review the current line before picking again.',409);
      return json({ok:true});
    }
    const game=await query('SELECT * FROM games WHERE id=?',gameId).first();
    if(!game)fail('Matchup not found.',404);
    let side=b.side,team=null;
    if(game.section===playoffSection){
      const games=(await query('SELECT * FROM games').all()).results;
      const slots=bracketSlots(games).get(gameId)!;
      team=clean(b.team);
      side=slots.away.viable.includes(team)?'away':slots.home.viable.includes(team)?'home':null;
      if(side){
        const source=game[side+'_source'];
        if(source){
          const feeder=await query('SELECT team FROM sheet_picks WHERE sheet=? AND game=?',sheetId,source).first();
          if(team!==(feeder?.team||slots[side].actual))fail('Pick the advancing team in the previous round first.',409);
        }
      }
    }
    if(!['away','home'].includes(side))fail('Choose an eligible team.');
    const line=validLine(b.line)?b.line:null;
    if(game.home_spread!==line)fail('The spread changed. Review the current line before picking again.',409);
    const timestamp=Date.now();
    const save=query(`INSERT INTO sheet_picks (sheet,game,side,team)
      SELECT s.id,g.id,?,? FROM sheets s JOIN games g ON g.id=?
      WHERE s.id=? AND s.uid=? AND ${sheetOpen} AND g.winner IS NULL AND g.home_spread IS ?
      ON CONFLICT(sheet,game) DO UPDATE SET side=excluded.side,team=excluded.team`,
      side,team,gameId,sheetId,user.id,timestamp,line);
    let saved;
    if(game.section===playoffSection){
      const clear=query(`WITH RECURSIVE downstream(id) AS (
        SELECT id FROM games WHERE away_source=? OR home_source=?
        UNION SELECT g.id FROM games g JOIN downstream d ON g.away_source=d.id OR g.home_source=d.id
      ) DELETE FROM sheet_picks
      WHERE sheet=? AND ${sheetOpen} AND game IN (SELECT g.id FROM games g JOIN downstream d ON g.id=d.id WHERE g.winner IS NULL)
        AND team=(SELECT p.team FROM sheet_picks p JOIN games g ON g.id=p.game
          WHERE p.sheet=? AND p.game=? AND g.winner IS NULL AND p.team<>?)`,
        gameId,gameId,sheetId,timestamp,sheetId,gameId,team);
      [,saved]=await env.DB.batch([clear,save]);
    }else saved=await save.run();
    if(!saved.meta.changes)fail('This game is locked or the sheet is unavailable.',409);
    if(game.section===playoffSection){
      const {results:bracketPicks}=await query(`SELECT p.game,p.side,p.team FROM sheet_picks p
        JOIN games g ON g.id=p.game WHERE p.sheet=? AND g.section=?`,sheetId,playoffSection).all();
      return json({ok:true,bracketPicks});
    }
    return json({ok:true})
  }
  if(path==='/api/tiebreaker'){
    if(typeof b.total!=='number'||!Number.isInteger(b.total)||b.total<0||b.total>1000)
      fail('Enter a whole-number total between 0 and 1000.');
    // Store a single guess as (total, 0) in the legacy two-score table. Reads sum either format.
    const saved=await query(`INSERT INTO score_guesses (sheet,game,winning,losing)
      SELECT s.id,g.id,?,0 FROM sheets s CROSS JOIN games g
      WHERE s.id=? AND s.uid=? AND g.championship=1 AND ${sheetOpen} AND g.winner IS NULL
      ON CONFLICT(sheet) DO UPDATE SET game=excluded.game,winning=excluded.winning,losing=excluded.losing`,
      b.total,clean(b.sheet),user.id,Date.now()).run();
    if(!saved.meta.changes)fail('The tiebreaker is locked or unavailable.',409);
    return json({ok:true});
  }
  if(!user.admin)fail('Admin access required.',403);
  if(path==='/api/participant-payment'){
    if(typeof b.paid!=='boolean')fail('Choose a payment status.');
    const result=await query(`UPDATE sheets SET paid_at=? WHERE id=? AND (?=0 OR payment_method IS NOT 'fun')`,
      b.paid?Date.now():null,clean(b.sheet),Number(b.paid)).run();
    if(!result.meta.changes)fail('Sheet not found or marked just for fun.',409);
    return json({ok:true});
  }
  if(path==='/api/league-update-sent'){
    if(!Array.isArray(b.snapshot)||b.snapshot.some((entry:unknown)=>typeof entry!=='string'||entry.length>160)||
      (b.lastSent!==null&&!Number.isSafeInteger(b.lastSent)))fail('Generate a new update before marking it sent.');
    const saved=await query(`INSERT INTO league_email_updates (id,sent_at,results)
      SELECT 1,?,? WHERE ? IS NULL OR EXISTS(SELECT 1 FROM league_email_updates WHERE id=1 AND sent_at=?)
      ON CONFLICT(id) DO UPDATE SET sent_at=excluded.sent_at,results=excluded.results
      WHERE league_email_updates.sent_at=?`,now,JSON.stringify(b.snapshot),b.lastSent,b.lastSent,b.lastSent).run();
    if(!saved.meta.changes)fail('A newer update was already marked sent. Generate a fresh draft.',409);
    return json({sentAt:now});
  }
  if(path==='/api/game-remove'){
    const id=clean(b.game);
    if(await query('SELECT id FROM games WHERE away_source=? OR home_source=? LIMIT 1',id,id).first())
      fail('Remove the later bracket matchups that depend on this game first.',409);
    try{
      const results=await env.DB.batch([
        query('INSERT OR IGNORE INTO removed_kickoffs SELECT kickoff FROM games WHERE id=? AND kickoff<=?',id,Date.now()),
        query('DELETE FROM score_guesses WHERE game=?',id),
        query('DELETE FROM total_picks WHERE game=?',id),
        query('DELETE FROM sheet_picks WHERE game=?',id),
        query('DELETE FROM games WHERE id=?',id)
      ]);
      if(!results.at(-1)?.meta.changes)fail('Game not found.',404);
    }catch(error){
      if(error instanceof Response)throw error;
      fail('Could not remove the game. Check for matchups that depend on it.',409);
    }
    return json({ok:true});
  }
  if(path==='/api/cfbd/bracket-records'){
    const season=cfbdSeason(b.year);
    const bracket=(await query('SELECT * FROM games WHERE section=?',playoffSection).all()).results;
    const games=bracket.filter(game=>!game.bowl.startsWith('[Test] ')&&
      seasonForDay(new Date(game.kickoff).toISOString().slice(0,10))===season);
    if(!games.length)fail('No saved playoff games for that season.',404);
    const [recordFeed,gameFeed]=await Promise.allSettled([
      cfbdGet(env.CFBD_API_KEY,'/records?year='+season),
      cfbdGet(env.CFBD_API_KEY,'/games?year='+season+'&seasonType=regular')
    ]);
    if(recordFeed.status==='rejected'&&gameFeed.status==='rejected')throw recordFeed.reason;
    const records=recordsBySchool(recordFeed.status==='fulfilled'?recordFeed.value:[]);
    const changes=games.flatMap(game=>['away','home'].flatMap(side=>{
      if(game[side+'_source']||!game[side])return [];
      const record=records.get(schoolKey(game[side]));
      if(!record)return [];
      const fields=[['conference',clean(record.conference,120)],['record',recordText(record.total)],
        ['conference_record',recordText(record.conferenceGames)]]
        .filter(([key,value])=>value&&!game[side+'_'+key]);
      if(!fields.length)return [];
      // Fill blank fields only, including if a manual edit was saved while CFBD was loading.
      const updates=fields.map(([key])=>`${side}_${key}=COALESCE(NULLIF(${side}_${key},''),?)`);
      return [query(`UPDATE games SET ${updates.join(',')} WHERE id=? AND ${side}=? AND section=?`,
        ...fields.map(([,value])=>value),game.id,game[side],playoffSection)];
    }));
    const schools=new Set<string>(games.flatMap(game=>['away','home']
      .filter(side=>!game[side+'_source']&&game[side]).map(side=>schoolKey(game[side]))));
    const stats=bracketTeamStats(gameFeed.status==='fulfilled'?gameFeed.value:[],schools,now);
    const writes=stats.map(({school,...stats})=>query(`INSERT INTO bracket_team_stats (season,school_key,stats) VALUES (?,?,?)
      ON CONFLICT(season,school_key) DO UPDATE SET stats=excluded.stats`,season,school,JSON.stringify(stats)));
    const results=changes.length||writes.length?await env.DB.batch([...changes,...writes]):[];
    const count=results.slice(0,changes.length).reduce((count,result)=>count+result.meta.changes,0);
    return json({count,teams:stats.length,partial:recordFeed.status==='rejected'||gameFeed.status==='rejected'});
  }
  if(path==='/api/cfbd/bracket'){
    const season=cfbdSeason(b.year);
    if(b.sample===true&&!env.ENABLE_TEST_BRACKET)fail('Test bracket imports are disabled.',403);
    const games=b.sample===true?historicalBracket(true):cfbdBracket(await cfbdGet(env.CFBD_API_KEY,'/playoffs/cfp?year='+season));
    const revision=hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(games))));
    if(revision!==b.revision)fail('The bracket changed. Preview the latest version before saving.',409);
    const ordered=orderBracket(games,Date.now());
    if(!ordered)fail('Only complete bracket schedules with future kickoffs can be saved.',409);
    if(await query('SELECT id FROM games WHERE section=? LIMIT 1',playoffSection).first())
      fail('A playoff bracket already exists. Use the existing matchup editor.',409);
    const ids=new Map(ordered.map(game=>[game.id,random()]));
    const records=b.sample===true?new Map<string,TeamRecord>():
      recordsBySchool(await cfbdGet(env.CFBD_API_KEY,'/records?year='+season).catch(()=>[]));
    try{
      await env.DB.batch(ordered.map(game=>{
        const [away,home]=game.slots;
        const awayRecord=away.source?undefined:records.get(schoolKey(away.school));
        const homeRecord=home.source?undefined:records.get(schoolKey(home.school));
        return query(`INSERT INTO games (id,bowl,away,home,kickoff,section,away_source,home_source,
          championship,location,away_rank,home_rank,away_conference,home_conference,away_seed,home_seed,
          away_record,home_record,away_conference_record,home_conference_record)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ids.get(game.id),game.bowl,away.source?'':away.school,home.source?'':home.school,game.kickoff,playoffSection,
          away.source?ids.get(away.source):null,home.source?ids.get(home.source):null,Number(game.championship),game.location,
          away.source||away.rank==null?'':String(away.rank),home.source||home.rank==null?'':String(home.rank),
          away.source?'':away.conference||clean(awayRecord?.conference,120),
          home.source?'':home.conference||clean(homeRecord?.conference,120),
          away.source?null:away.seed,home.source?null:home.seed,
          recordText(awayRecord?.total),recordText(homeRecord?.total),
          recordText(awayRecord?.conferenceGames),recordText(homeRecord?.conferenceGames));
      }));
    }catch{fail('The bracket could not be saved. Check for an existing championship and try again.',409)}
    return json({count:ordered.length});
  }
  if(path==='/api/reschedule-game'){
    const game=await query('SELECT * FROM games WHERE id=?',clean(b.game)).first();
    if(!game)fail('Game not found.',404);
    if(game.winner||game.kickoff!==b.expectedKickoff)fail('The saved schedule changed. Refresh before rescheduling.',409);
    const kickoff=b.kickoff;
    if(!Number.isSafeInteger(kickoff)||kickoff<=now||kickoff>8640000000000000||kickoff===game.kickoff)
      fail('Enter a different future kickoff.');
    const conflicts=await query(`SELECT 1 FROM games WHERE
      ((id=? OR id=?) AND kickoff>=?) OR ((away_source=? OR home_source=?) AND kickoff<=?)`,
      game.away_source,game.home_source,kickoff,game.id,game.id,kickoff).first();
    if(conflicts)fail('Keep the kickoff between the earlier and later playoff games.');
    const changes=await env.DB.batch(kickoffChange(query,game,kickoff,Date.now()));
    if(!changes.at(-1)?.meta.changes)fail('The saved schedule changed. Refresh before rescheduling.',409);
    return json({ok:true});
  }
  if(path==='/api/game'||path==='/api/game-details'){
    const section=clean(b.section,60)||'Money Line';
    const awayFact=clean(b.awayFact,400),homeFact=clean(b.homeFact,400);
    const detailNames=['location','watchOn','awayRank','homeRank','awayConference','homeConference',
      'awayRecord','homeRecord','awayConferenceRecord','homeConferenceRecord'];
    const details=detailNames.map(key=>clean(b[key],120));
    const odds=['awayMoneyline','homeMoneyline'].map(key=>{
      const value=b[key];
      if(value==null||value==='')return null;
      const parsed=moneylineValue(value);
      if(parsed==null)fail('Enter American moneyline odds such as +150 or -175.');
      return parsed;
    });
    if(detailNames.some((key,index)=>b[key]&&details[index]!==b[key].trim()))fail('Keep game details to 120 characters.');
    if((typeof b.awayFact==='string'&&b.awayFact.trim()&&!awayFact)||(typeof b.homeFact==='string'&&b.homeFact.trim()&&!homeFact))fail('Keep each fact to 400 characters.');
    const total=section==='Over/Under'?b.total:null,spread=section==='Spreads'?b.spread:null;
    if(section==='Over/Under'&&(!validLine(total)||total<=0))fail('Enter a positive over/under line.');
    if(section==='Spreads'&&!validLine(spread))fail('Enter the signed home-team spread.');
    if(path==='/api/game-details'){
      const game=await query('SELECT * FROM games WHERE id=?',clean(b.game)).first();
      if(!game)fail('Game not found.',404);
      const bracket=game.section===playoffSection;
      if(section===game.section){
        for(const [index,side] of ['away','home'].entries()){
          if(b[side+'Moneyline']===undefined)odds[index]=game[side+'_moneyline'];
        }
      }
      if(section!==game.section&&(bracket||!bowlSections.includes(section)))fail('Choose a bowl game section.');
      const bowl=b.bowl===undefined?game.bowl:clean(b.bowl);
      const away=b.away===undefined?game.away:clean(b.away),home=b.home===undefined?game.home:clean(b.home);
      const kickoff=b.kickoff===undefined?game.kickoff:b.kickoff;
      const teamsChanged=away!==game.away||home!==game.home;
      if(!bowl)fail('Enter a bowl name.');
      if(teamsChanged&&(bracket||!schoolKey(away)||!schoolKey(home)||schoolKey(away)===schoolKey(home)))
        fail('Enter two different schools for the bowl matchup.');
      if(kickoff!==game.kickoff&&(bracket||!Number.isSafeInteger(kickoff)||kickoff<=now||kickoff>8640000000000000))
        fail('Enter a future kickoff for the bowl matchup.');
      const update=`UPDATE games SET section=?,away_fact=?,home_fact=?,total_line=?,home_spread=?,
        location=?,watch_on=?,away_rank=?,home_rank=?,away_conference=?,home_conference=?,
        away_record=?,home_record=?,away_conference_record=?,home_conference_record=?,away_moneyline=?,home_moneyline=?,
        bowl=?,away=?,home=?,kickoff=?`;
      const values=[section,awayFact,homeFact,total,spread,...details,...odds,bowl,away,home,kickoff];
      const lineColumn=section==='Over/Under'?'total_line':section==='Spreads'?'home_spread':null;
      const newLine=section==='Over/Under'?total:spread;
      if(b.lineCorrection===true&&(section!==game.section||!lineColumn||b.expectedLine!==game[lineColumn]))
        fail('The saved line changed. Refresh before correcting it.',409);
      if(section===game.section&&lineColumn&&newLine!==game[lineColumn]){
        if(b.lineCorrection!==true||teamsChanged||kickoff!==game.kickoff)
          fail('Confirm the line correction by itself before saving.',409);
        const table=section==='Over/Under'?'total_picks':'sheet_picks';
        const eligible=`id=? AND section=? AND ${lineColumn} IS ? AND kickoff=? AND away=? AND home=?
          AND winner IS NULL AND ${sheetOpen}`;
        const match=[game.id,game.section,b.expectedLine,game.kickoff,game.away,game.home,Date.now()];
        const [cleared,updated]=await env.DB.batch([
          query(`DELETE FROM ${table} WHERE game IN (SELECT id FROM games WHERE ${eligible})`,...match),
          query(`${update} WHERE ${eligible}`,...values,...match)
        ]);
        if(!updated.meta.changes)fail('The saved line changed or sheets have locked. Refresh and try again.',409);
        return json({ok:true,cleared:cleared.meta.changes});
      }
      const result=await query(`${update}
        WHERE id=? AND section=? AND kickoff=? AND away=? AND home=? AND
        (section=? AND total_line IS ? AND home_spread IS ? AND away=? AND home=? AND kickoff=? OR
          kickoff>? AND winner IS NULL AND section<>? AND away_source IS NULL AND home_source IS NULL AND championship=0
          AND ${sheetOpen}
          AND NOT EXISTS (SELECT 1 FROM games next WHERE next.away_source=games.id OR next.home_source=games.id)
          AND NOT EXISTS (SELECT 1 FROM sheet_picks p WHERE p.game=games.id)
          AND NOT EXISTS (SELECT 1 FROM total_picks p WHERE p.game=games.id))`,
        ...values,game.id,game.section,game.kickoff,game.away,game.home,section,total,spread,away,home,kickoff,
        now,playoffSection,Date.now()).run();
      if(!result.meta.changes)fail('The game changed or its section, scoring lines, teams, or kickoff are locked. Refresh and try again.',409);
      return json({ok:true});
    }
    const bowl=clean(b.bowl),away=clean(b.away),home=clean(b.home),kickoff=Number(b.kickoff);
    const awaySource=section===playoffSection?clean(b.awaySource)||null:null;
    const homeSource=section===playoffSection?clean(b.homeSource)||null:null;
    const championship=section===playoffSection&&b.championship===true?1:0;
    if(!bowl||(!away&&!awaySource)||(!home&&!homeSource)||(!awaySource&&!homeSource&&away.toLowerCase()===home.toLowerCase())||!Number.isSafeInteger(kickoff)||kickoff<=now||kickoff>8640000000000000)fail('Enter a bowl, two different teams or playoff slots, and a future kickoff.');
    if(awaySource&&awaySource===homeSource)fail('Choose different feeder games.');
    for(const source of [awaySource,homeSource]){
      if(source&&!await query('SELECT id FROM games WHERE id=? AND section=? AND kickoff<? AND championship=0',source,playoffSection,kickoff).first())fail('Select an earlier playoff matchup.');
    }
    const made=await query(`INSERT OR IGNORE INTO games
      (id,bowl,away,home,kickoff,section,away_fact,home_fact,total_line,home_spread,away_source,home_source,championship,
       location,watch_on,away_rank,home_rank,away_conference,home_conference,away_record,home_record,away_conference_record,home_conference_record,away_moneyline,home_moneyline)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      random(),bowl,away,home,kickoff,section,awayFact,homeFact,total,spread,awaySource,homeSource,championship,...details,...odds).run();
    if(!made.meta.changes)fail('A championship game is already configured.',409);
    return json({ok:true})
  }
  if(path==='/api/result'){
    if(!validScore(b.away)||!validScore(b.home)||b.away===b.home)fail('Enter two different non-negative final scores.');
    const games=(await query('SELECT * FROM games').all()).results;
    const game=games.find(entry=>entry.id===clean(b.game));
    if(!game||game.kickoff>now)fail('Results open at kickoff.');
    const slots=bracketSlots(games).get(game.id)!;
    if(!slots.away.actual||!slots.home.actual)fail('Record the earlier playoff results first.');
    if(!(await finalScoreWrite(query,game,{away:b.away,home:b.home}).run()).meta.changes)
      fail('Correct the dependent playoff result first.',409);
    return json({ok:true})
  }
  return json({error:'Unknown endpoint'},404)
 }catch(e){return e instanceof Response?json({error:await e.text()},e.status):json({error:e instanceof SyntaxError?'Invalid request.':'Could not complete request.'},e instanceof SyntaxError?400:500)}
}};
