type ScoreGame=Game & {kickoff:number,bowl:string};
type Scores={away:number,home:number};
type ScoreFeedRow={id:number,startDate:string,away:string,home:string,completed:boolean,startTimeTBD?:boolean,
  awayPoints:unknown,homePoints:unknown};
type ScoreQuery=(sql:string,...values:unknown[])=>Statement;
const scoreHour=3600000;

function postseasonScores(rows:any):ScoreFeedRow[]{
  return (Array.isArray(rows)?rows:[]).map(row=>({
    ...row,away:row.awayTeam,home:row.homeTeam,completed:row.completed===true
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

function kickoffChange(query:ScoreQuery,game:ScoreGame,kickoff:number,now:number){
  const current='id=? AND kickoff=? AND away=? AND home=? AND away_source IS ? AND home_source IS ? AND winner IS NULL';
  const match=[game.id,game.kickoff,game.away,game.home,game.away_source,game.home_source];
  // A delay found after the original kickoff must never reopen picks.
  return [
    query(`INSERT OR IGNORE INTO removed_kickoffs SELECT kickoff FROM games WHERE ${current} AND kickoff<=?`,...match,now),
    query(`UPDATE games SET kickoff=? WHERE ${current}`,kickoff,...match)
  ];
}

async function syncGameScores(env:Env,now:number){
  if(!env.CFBD_API_KEY)return;
  const query:ScoreQuery=(sql,...values)=>env.DB.prepare(sql).bind(...values);
  const games:ScoreGame[]=(await query('SELECT * FROM games').all()).results;
  const slots=bracketSlots(games);
  const byId=new Map(games.map(game=>[game.id,game]));
  const minute=Math.floor(now/60000);
  const seasons=new Map<number,{game:ScoreGame,preflight:boolean}[]>();
  for(const game of games){
    if(game.winner||game.bowl.startsWith('[Test] '))continue;
    const matchup=slots.get(game.id);
    if(!matchup?.away.actual||!matchup.home.actual)continue;
    const elapsed=now-game.kickoff;
    // A two-minute window makes this one check per game, even for off-minute kickoffs.
    const preflight=elapsed>=-15*60000&&elapsed<-13*60000;
    const finalDue=elapsed>=3*scoreHour&&elapsed<48*scoreHour&&(elapsed<6*scoreHour||minute%30===0);
    if(!preflight&&!finalDue)continue;
    const season=seasonForDay(new Date(game.kickoff).toISOString().slice(0,10));
    const batch=seasons.get(season)||[];
    batch.push({game,preflight});
    seasons.set(season,batch);
  }
  if(!seasons.size)return;

  const info=await cfbdGet(env.CFBD_API_KEY,'/info');
  if(!info)return;
  // Keep a reserve for commissioner imports and manual lookups.
  let balance=info.monthlyLimit===null?Infinity:info.remainingCalls;
  for(const [season,batch] of seasons){
    if(!(balance>100))break;
    const due=batch.filter(entry=>entry.preflight||balance>250||minute%10===0);
    if(!due.length)continue;
    const rows=postseasonScores(await cfbdGet(env.CFBD_API_KEY,'/games?year='+season+'&seasonType=postseason'));
    balance--;
    const writes:Statement[]=[];
    for(const {game,preflight} of due){
      const row=matchScore(game,slots.get(game.id)!,rows,48);
      if(!row)continue;
      const revised=Date.parse(row.startDate);
      if(!row.completed&&row.startTimeTBD!==true&&revised!==game.kickoff&&
        (revised>now||revised>game.kickoff)){
        writes.push(...kickoffChange(query,game,revised,Math.max(now,Date.now())));
      }else if(!preflight&&now-Math.max(game.kickoff,revised)>=3*scoreHour){
        const score=finalScore(row);
        if(score)writes.push(finalScoreWrite(query,game,score,byId));
      }
    }
    if(writes.length)await env.DB.batch(writes);
  }
}
