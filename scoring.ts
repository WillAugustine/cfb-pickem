type Game = {
  id: string, section: string, away: string, home: string,
  away_source: string | null, home_source: string | null,
  away_score: number | null, home_score: number | null,
  winner: 'away' | 'home' | null, home_spread: number | null,
  total_line: number | null, championship: number
};
type BracketSlot = { teams: string[], viable: string[], actual: string | null };
const playoffSection = 'College Football Playoffs';
const validLine = (value:unknown):value is number =>
  typeof value==='number' && Math.abs(value)<=500 && Number.isInteger(value*2);
const validScore = (value:unknown):value is number =>
  typeof value==='number' && Number.isInteger(value) && value>=0 && value<=500;

function bracketSlots(games: Game[]) {
  const slots = new Map<string, {away: BracketSlot, home: BracketSlot}>();
  const schedule = new Map(games.map(game=>[game.id,game]));
  function get(game: Game) {
    const known = slots.get(game.id);
    if (known) return known;
    function slot(side: 'away' | 'home'): BracketSlot {
      const sourceId = side === 'away' ? game.away_source : game.home_source;
      const source = sourceId ? schedule.get(sourceId) : undefined;
      if (!source) return {teams:[game[side]], viable:[game[side]], actual:game[side]};
      const earlier = get(source);
      const actual = source.winner ? earlier[source.winner].actual : null;
      return {
        teams:[...new Set([...earlier.away.teams,...earlier.home.teams])],
        viable:actual?[actual]:[...new Set([...earlier.away.viable,...earlier.home.viable])],
        actual
      };
    }
    const result = {away:slot('away'),home:slot('home')};
    slots.set(game.id,result);
    return result;
  }
  for (const game of games) get(game);
  return slots;
}

function settledPick(game:Game,row:any,slots:ReturnType<typeof bracketSlots>){
  if(row.kind==='total'||game.home_spread!==null){
    if(game.away_score===null||game.home_score===null)return null;
    const total=row.kind==='total';
    if(total&&game.total_line===null)return null;
    const margin=total?game.away_score+game.home_score-game.total_line!:
      game.home_score-game.away_score+game.home_spread!;
    return margin===0?0:row.side===(margin>0?(total?'over':'home'):(total?'under':'away'))?(total?1:2):0;
  }
  if(!game.winner)return null;
  return (game.section===playoffSection&&row.team
    ?slots.get(game.id)![game.winner].actual===row.team
    :game.winner===row.side)?2:0;
}

function playoffPickAlive(game:Game,team:string|null,slots:ReturnType<typeof bracketSlots>){
  const matchup=slots.get(game.id)!;
  return game.section!==playoffSection||!team||matchup.away.viable.includes(team)||matchup.home.viable.includes(team);
}

function comparisonOutcome(game:Game|undefined,pick:any,slots:ReturnType<typeof bracketSlots>){
  if(!game)return null;
  const points=settledPick(game,pick,slots);
  if(points===null)return pick.kind==='team'&&!playoffPickAlive(game,pick.team,slots)?'eliminated':null;
  if(points>0)return 'correct';
  return pickIsPush(game,pick.kind==='total')?'push':'incorrect';
}

function pickIsPush(game:Game,total:boolean){
  const {home_score:home,away_score:away}=game;
  return home!==null&&away!==null&&(total?home+away===game.total_line:
    game.home_spread!==null&&home-away+game.home_spread===0);
}

function leaguePickHighlights(games:(Game&{bowl:string,kickoff:number})[],rows:any[],slots:ReturnType<typeof bracketSlots>){
  const byId=new Map(games.filter(game=>game.winner).map(game=>[game.id,game]));
  const markets=new Map<string,{id:string,name:string,detail:string,kind:string,kickoff:number,correct:number,picks:number,
    firstCorrect?:{sheet:string,choice:string}}>();
  const pointsBySheet=new Map<string,number>();
  const gradedBySheet=new Map<string,{correct:number,total:number}>();
  for(const row of rows){
    const game=byId.get(row.game);
    if(!game)continue;
    const points=settledPick(game,row,slots);
    if(points===null)continue;
    pointsBySheet.set(row.sheet,(pointsBySheet.get(row.sheet)||0)+points);
    if(pickIsPush(game,row.kind==='total'))continue;
    const matchup=slots.get(game.id)!;
    const away=matchup.away.actual||game.away,home=matchup.home.actual||game.home;
    const kind=row.kind==='total'?'total':game.home_spread!==null?'spread':'winner';
    const id=game.id+':'+kind;
    let market=markets.get(id);
    if(!market){
      const result=game.away_score!==null&&game.home_score!==null?
        away+' '+game.away_score+' – '+home+' '+game.home_score:away+' vs. '+home;
      const detail=kind==='total'?result+' · Line '+game.total_line:result;
      market={id,name:game.bowl+' '+kind,detail,kind,kickoff:game.kickoff,correct:0,picks:0};
      markets.set(id,market);
    }
    market.picks++;
    const accuracy=gradedBySheet.get(row.sheet)||{correct:0,total:0};
    accuracy.total++;
    if(points>0){
      market.correct++;
      accuracy.correct++;
      if(market.correct===1){
        const choice=row.kind==='total'?(row.side==='over'?'Over':'Under'):
          row.team||(row.side==='away'?away:home);
        market.firstCorrect={sheet:row.sheet,choice};
      }
    }
    gradedBySheet.set(row.sheet,accuracy);
  }
  const orderedMarkets=[...markets.values()].sort((a,b)=>b.correct/b.picks-a.correct/a.picks);
  return {orderedMarkets,pointsBySheet,gradedBySheet};
}

function biggestLosers(ranks:ReturnType<typeof rankSheets>,gradedBySheet:Map<string,{correct:number,total:number}>){
  const misses=(id:string)=>{
    const accuracy=gradedBySheet.get(id);
    return accuracy?accuracy.total-accuracy.correct:0;
  };
  const count=Math.max(0,...ranks.map(entry=>misses(entry.id)));
  return count?{count,names:ranks.filter(entry=>misses(entry.id)===count).map(entry=>entry.name)}:null;
}

function rankSheets(games: Game[], rows: any[], slots: ReturnType<typeof bracketSlots>) {
  const schedule = new Map(games.map(game=>[game.id,game]));
  const entries = new Map<string, {id:string,name:string,owner:string,points:number,remaining:number,error:number,rank:number,eligible:boolean,forFun:boolean}>();
  for (const row of rows) {
    const game = schedule.get(row.game);
    if (!game) continue;
    let entry = entries.get(row.sheet);
    if (!entry) {
      entry = {id:row.sheet,name:row.name,owner:row.owner,points:0,remaining:0,error:Infinity,rank:0,
        eligible:Boolean(row.eligible),forFun:Boolean(row.for_fun)};
      entries.set(row.sheet,entry);
    }
    if(row.kind==='total'&&game.total_line===null)continue;
    const points=settledPick(game,row,slots);
    if(points!==null)entry.points+=points;
    else if(row.kind==='total')entry.remaining+=1;
    else if(game.home_spread!==null||!game.winner&&playoffPickAlive(game,row.team,slots))entry.remaining+=2;
    if (row.actual_total !== null && row.guess_total !== null) {
      entry.error = Math.abs(row.actual_total-row.guess_total);
    }
  }
  const ranked = [...entries.values()].sort((a,b)=>b.points-a.points ||
    (a.error===b.error?0:a.error-b.error) || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner));
  return ranked.map((entry,index)=>{
    const previous = ranked[index-1];
    entry.rank = previous && entry.points===previous.points && entry.error===previous.error ? previous.rank : index+1;
    const {error,...publicEntry}=entry;
    return publicEntry;
  });
}
