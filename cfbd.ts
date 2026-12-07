async function cfbdGet(key:string|undefined,path:string){
  if(!key)fail('Set CFBD_API_KEY on the server to use CFBD imports.',503);
  let response:Response;
  try{
    response=await fetch('https://api.collegefootballdata.com'+path,{
      headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(7000)
    });
  }catch{fail('CFBD could not be reached. Try again or enter the details manually.',502)}
  if(!response.ok)fail('CFBD returned HTTP '+response.status+'. Check the season and API access.',502);
  return response.json();
}

function cfbdSeason(value:unknown){
  if(!/^20\d{2}$/.test(String(value)))fail('Enter a four-digit season year.');
  return Number(value);
}

function seasonForDay(day:string){
  return Number(day.slice(0,4))-(Number(day.slice(5,7))<=2?1:0);
}

function recordText(line?:RecordLine){
  return line&&Number.isInteger(line.wins)&&Number.isInteger(line.losses)
    ? [line.wins,line.losses,...(line.ties?[line.ties]:[])].join('-'):'';
}

function recordsBySchool(rows:unknown){
  return new Map<string,TeamRecord>((Array.isArray(rows)?rows:[])
    .filter(row=>typeof row?.team==='string'&&schoolKey(row.team))
    .map(row=>[schoolKey(row.team),row]));
}

type TeamResult={opponent:string,scored:number,allowed:number,kickoff:number};
function bracketTeamStats(rows:unknown,schools:Set<string>,now:number){
  const results=new Map<string,TeamResult[]>([...schools].map(school=>[school,[]]));
  const seen=new Set();
  for(const row of Array.isArray(rows)?rows:[]){
    const kickoff=Date.parse(row?.startDate);
    if(row?.completed!==true||!Number.isFinite(kickoff)||kickoff>now||
      !validScore(row.homePoints)||!validScore(row.awayPoints))continue;
    const home=clean(row.homeTeam),away=clean(row.awayTeam);
    const dedupe=row.id??JSON.stringify([home,away,kickoff]);
    if(!home||!away||seen.has(dedupe))continue;
    seen.add(dedupe);
    results.get(schoolKey(home))?.push({opponent:away,scored:row.homePoints,allowed:row.awayPoints,kickoff});
    results.get(schoolKey(away))?.push({opponent:home,scored:row.awayPoints,allowed:row.homePoints,kickoff});
  }
  return [...results].flatMap(([school,games])=>{
    if(!games.length)return [];
    const average=(field:'scored'|'allowed')=>games.reduce((sum,game)=>sum+game[field],0)/games.length;
    const recent=games.sort((a,b)=>b.kickoff-a.kickoff).slice(0,5);
    return [{school,gamesPlayed:games.length,pointsFor:average('scored'),pointsAgainst:average('allowed'),recent}];
  });
}

function cfbdOdds(rows:unknown,game:{away:string,home:string,kickoff:number}){
  const away=schoolKey(game.away),home=schoolKey(game.home);
  const matches=(Array.isArray(rows)?rows:[]).filter(row=>{
    const names=[schoolKey(row.awayTeam||''),schoolKey(row.homeTeam||'')];
    return names.includes(away)&&names.includes(home)&&Math.abs(Date.parse(row.startDate)-game.kickoff)<=12*3600000;
  });
  if(matches.length!==1)return [];
  const match=matches[0],reversed=schoolKey(match.homeTeam)===away;
  return (Array.isArray(match.lines)?match.lines:[]).map((line:any)=>{
    const spread=validLine(line.spread)?line.spread:null;
    return {
      provider:clean(line.provider,120)||'CFBD',
      spread:reversed&&spread!=null?-spread:spread,
      overUnder:validLine(line.overUnder)&&line.overUnder>0?line.overUnder:null,
      awayMoneyline:moneylineValue(reversed?line.homeMoneyline:line.awayMoneyline),
      homeMoneyline:moneylineValue(reversed?line.awayMoneyline:line.homeMoneyline)
    };
  }).filter((line:any)=>[line.spread,line.overUnder,line.awayMoneyline,line.homeMoneyline].some(value=>value!=null));
}

function cfbdBracket(data:any){
  const rounds=Array.isArray(data?.rounds)?data.rounds:[];
  const ranks=new Map((data?.participants||[]).map((entry:any)=>[entry.team?.id,entry.committeeRank]));
  return rounds.flatMap((round:any)=>(round.matchups||[]).map((match:any)=>{
    const slots=[...(match.slots||[])].sort((a,b)=>a.position-b.position);
    // Prefer the feed's home designation when it provides an actual matchup.
    if(slots.length===2 && match.game?.homeTeam?.id!=null && slots[0].participant?.id===match.game.homeTeam.id)slots.reverse();
    return {
      id:String(match.id??match.bracketSlot??''),round:round.name||match.roundName||round.code,
      championship:round.code==='championship'||match.round==='championship',
      bowl:clean(match.bowlName)||clean(match.roundName)||clean(round.name)||'CFP matchup',
      kickoff:Date.parse(match.startDate||match.game?.startDate||'')||null,
      location:clean(match.game?.venue,120),
      slots:slots.map((slot:any)=>({
        school:clean(slot.participant?.school),seed:slot.seed??null,
        conference:clean(slot.participant?.conference,120),
        rank:ranks.get(slot.participant?.id)??null,
        source:slot.source?.matchupId==null?null:String(slot.source.matchupId)
      }))
    };
  }));
}

// Historical fixture based on the official 2025-26 CFP bracket. Kickoffs can be shifted one year for local testing.
function historicalBracket(forTesting=false){
  const fixed=(school:string,seed:number)=>({school,seed,source:null,rank:null,conference:''});
  const winner=(source:string)=>({school:'',seed:null,source,rank:null,conference:''});
  const game=(id:string,round:string,bowl:string,slots:ReturnType<typeof fixed|typeof winner>[],kickoff:string)=>({
    id,round,bowl:forTesting?'[Test] '+bowl:bowl,slots,kickoff:forTesting?Date.parse(kickoff):null,championship:id==='final',location:''
  });
  return [
    game('r1','First round','First round', [fixed('Alabama',9),fixed('Oklahoma',8)], '2026-12-19T20:00:00-05:00'),
    game('r2','First round','First round', [fixed('Miami',10),fixed('Texas A&M',7)], '2026-12-20T12:00:00-05:00'),
    game('r3','First round','First round', [fixed('Tulane',11),fixed('Ole Miss',6)], '2026-12-20T15:30:00-05:00'),
    game('r4','First round','First round', [fixed('James Madison',12),fixed('Oregon',5)], '2026-12-20T19:30:00-05:00'),
    game('q1','Quarterfinals','Rose Bowl',[winner('r1'),fixed('Indiana',1)], '2027-01-01T16:00:00-05:00'),
    game('q2','Quarterfinals','Cotton Bowl',[winner('r2'),fixed('Ohio State',2)], '2026-12-31T19:30:00-05:00'),
    game('q3','Quarterfinals','Sugar Bowl',[winner('r3'),fixed('Georgia',3)], '2027-01-01T20:00:00-05:00'),
    game('q4','Quarterfinals','Orange Bowl',[winner('r4'),fixed('Texas Tech',4)], '2027-01-01T12:00:00-05:00'),
    game('s1','Semifinals','Peach Bowl',[winner('q1'),winner('q4')], '2027-01-09T19:30:00-05:00'),
    game('s2','Semifinals','Fiesta Bowl',[winner('q2'),winner('q3')], '2027-01-08T19:30:00-05:00'),
    game('final','Championship','National Championship',[winner('s1'),winner('s2')], '2027-01-19T19:30:00-05:00')
  ];
}

function orderBracket(games:ReturnType<typeof cfbdBracket>,now:number){
  const ordered=[...games].sort((a,b)=>(a.kickoff??0)-(b.kickoff??0));
  const seen=new Map<string,number>();
  if(!ordered.length||ordered.length>32||ordered.filter(game=>game.championship).length!==1)return null;
  for(const game of ordered){
    if(!game.id||seen.has(game.id)||!game.kickoff||game.kickoff<=now||game.slots.length!==2||
       game.slots.some(slot=>slot.source?(seen.get(slot.source)??Infinity)>=game.kickoff!:!slot.school))return null;
    if(game.slots[0].source&&game.slots[0].source===game.slots[1].source)return null;
    seen.set(game.id,game.kickoff);
  }
  return ordered;
}
