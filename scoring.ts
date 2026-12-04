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
    const hasScore = game.away_score !== null && game.home_score !== null;
    if (row.kind === 'total') {
      if (game.total_line === null) continue;
      if (!hasScore) entry.remaining += 1;
      else {
        const margin = game.away_score! + game.home_score! - game.total_line;
        if ((margin>0 && row.side==='over') || (margin<0 && row.side==='under')) entry.points += 1;
      }
    } else if (game.home_spread !== null) {
      if (!hasScore) entry.remaining += 2;
      else {
        const margin = game.home_score! - game.away_score! + game.home_spread;
        if ((margin>0 && row.side==='home') || (margin<0 && row.side==='away')) entry.points += 2;
      }
    } else if (game.section === playoffSection && row.team) {
      const gameSlots = slots.get(game.id)!;
      if (game.winner && gameSlots[game.winner].actual === row.team) entry.points += 2;
      else if (!game.winner && [...gameSlots.away.viable,...gameSlots.home.viable].includes(row.team)) entry.remaining += 2;
    } else {
      if (!game.winner) entry.remaining += 2;
      else if (game.winner === row.side) entry.points += 2;
    }
    if (row.actual_winning !== null && row.guess_winning !== null) {
      entry.error = Math.abs(row.actual_winning-row.guess_winning)+Math.abs(row.actual_losing-row.guess_losing);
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
