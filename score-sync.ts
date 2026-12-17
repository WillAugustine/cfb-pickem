type ScoreGame=Game & {kickoff:number,bowl:string};
type Scores={away:number,home:number};
type ScoreFeedRow={id:number,startDate:string,away:string,home:string,completed:boolean,
  awayPoints:unknown,homePoints:unknown,status?:string,period?:unknown,clock?:unknown,possession?:unknown};
type ScoreQuery=(sql:string,...values:unknown[])=>Statement;
const scoreHour=3600000;

function postseasonScores(rows:any):ScoreFeedRow[]{
  return (Array.isArray(rows)?rows:[]).map(row=>({
    ...row,away:row.awayTeam,home:row.homeTeam,completed:row.completed===true
  }));
}

function scoreboardScores(rows:any):ScoreFeedRow[]{
  return (Array.isArray(rows)?rows:[]).map(row=>({
    id:row.id,startDate:row.startDate,away:row.awayTeam?.name,home:row.homeTeam?.name,
    awayPoints:row.awayTeam?.points,homePoints:row.homeTeam?.points,
    completed:row.status==='completed',status:row.status,period:row.period,
    clock:row.clock,possession:row.possession
  }));
}

function matchScore(game:ScoreGame,slots:{away:BracketSlot,home:BracketSlot},rows:ScoreFeedRow[],windowHours:number){
  const away=schoolKey(slots.away.actual||''),home=schoolKey(slots.home.actual||'');
  if(!away||!home||away===home)return;
  const matches=rows.flatMap(row=>{
    if(Math.abs(Date.parse(row.startDate)-game.kickoff)>windowHours*scoreHour||!Number.isFinite(Date.parse(row.startDate)))return [];
    const providerAway=schoolKey(clean(row.away)),providerHome=schoolKey(clean(row.home));
    if(providerAway===away&&providerHome===home)return [row];
    if(providerAway===home&&providerHome===away)return [{...row,awayPoints:row.homePoints,homePoints:row.awayPoints}];
    return [];
  });
  if(matches.length===1)return matches[0];
}

function finalScore(row?:ScoreFeedRow):Scores|undefined{
  if(row?.completed&&validScore(row.awayPoints)&&validScore(row.homePoints)&&row.awayPoints!==row.homePoints)
    return {away:row.awayPoints,home:row.homePoints};
}

function finalScoreWrite(query:ScoreQuery,game:ScoreGame,score:Scores,sources?:Map<string,ScoreGame>){
  const winner=score.away>score.home?'away':'home';
  const condition=sources?`winner IS NULL AND away=? AND home=? AND kickoff=?
    AND away_source IS ? AND home_source IS ?
    AND (away_source IS NULL OR (SELECT winner FROM games WHERE id=games_outer.away_source)=?)
    AND (home_source IS NULL OR (SELECT winner FROM games WHERE id=games_outer.home_source)=?)`:`(winner IS NULL OR winner=? OR NOT EXISTS (
      SELECT 1 FROM games next WHERE next.winner IS NOT NULL AND (next.away_source=games_outer.id OR next.home_source=games_outer.id)
    ))`;
  const values=sources?[game.away,game.home,game.kickoff,game.away_source,game.home_source,
    sources.get(game.away_source||'')?.winner??null,sources.get(game.home_source||'')?.winner??null]:[winner];
  return query(`UPDATE games AS games_outer SET winner=?,away_score=?,home_score=? WHERE id=? AND ${condition}`,
    winner,score.away,score.home,game.id,...values);
}

async function syncGameScores(env:Env,now:number){
  if(!env.CFBD_API_KEY)return;
  const query:ScoreQuery=(sql,...values)=>env.DB.prepare(sql).bind(...values);
  const games:ScoreGame[]=(await query('SELECT * FROM games').all()).results;
  const slots=bracketSlots(games);
  const byId=new Map(games.map(game=>[game.id,game]));
  const due=games.filter(game=>!game.winner&&game.kickoff<=now&&game.kickoff>now-48*scoreHour&&
    !game.bowl.startsWith('[Test] ')&&slots.get(game.id)?.away.actual&&slots.get(game.id)?.home.actual);
  if(!due.length)return;

  const info=await cfbdGet(env.CFBD_API_KEY,'/info');
  if(!info)return;
  const live=info.features?.scoreboard===true;
  const scoreboard=live?await cfbdGet(env.CFBD_API_KEY,'/scoreboard').then(scoreboardScores).catch(error=>{
    console.warn('CFBD scoreboard unavailable',error instanceof Error?error.message:'Provider error');
    return [];
  }):[];
  const writes:Statement[]=[];
  const pending:ScoreGame[]=[];
  for(const game of due){
    const row=matchScore(game,slots.get(game.id)!,scoreboard,2);
    const score=finalScore(row);
    if(score){
      writes.push(finalScoreWrite(query,game,score,byId));
    }else if(row?.status==='in_progress'){
      const snapshot=JSON.stringify({
        away:validScore(row.awayPoints)?row.awayPoints:null,
        home:validScore(row.homePoints)?row.homePoints:null,
        period:validScore(row.period)&&row.period>0?row.period:null,
        clock:clean(row.clock,20),possession:clean(row.possession,60)
      });
      writes.push(query(`INSERT INTO game_live_scores (game,updated_at,snapshot) VALUES (?,?,?)
        ON CONFLICT(game) DO UPDATE SET updated_at=excluded.updated_at,snapshot=excluded.snapshot
        WHERE game_live_scores.updated_at<=excluded.updated_at`,game.id,now,snapshot));
    }else{
      pending.push(game);
    }
  }
  // Keep a reserve for commissioner imports and manual lookups.
  let balance=info.monthlyLimit===null?Infinity:info.remainingCalls;
  const minute=Math.floor(now/60000);
  const seasons=new Map<number,ScoreGame[]>();
  for(const game of pending){
    if((now-game.kickoff>=6*scoreHour&&minute%30!==0)||(balance<=250&&minute%15!==0))continue;
    const season=seasonForDay(new Date(game.kickoff).toISOString().slice(0,10));
    const batch=seasons.get(season)||[];
    batch.push(game);
    seasons.set(season,batch);
  }
  if(writes.length)await env.DB.batch(writes.splice(0));
  for(const [season,batch] of seasons){
    if(!(balance>100))break;
    const rows=postseasonScores(await cfbdGet(env.CFBD_API_KEY,'/games?year='+season+'&seasonType=postseason'));
    balance--;
    for(const game of batch){
      const score=finalScore(matchScore(game,slots.get(game.id)!,rows,2));
      if(score)writes.push(finalScoreWrite(query,game,score,byId));
    }
  }
  if(writes.length)await env.DB.batch(writes);
}
