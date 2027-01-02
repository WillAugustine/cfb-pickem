export const playoffSection='College Football Playoffs';

function bracketOrder(games){
  const byId=new Map(games.map(game=>[game.id,game]));
  const ordered=[];
  const seen=new Set();
  function visit(game){
    if(seen.has(game.id))return;
    seen.add(game.id);
    for(const side of ['away','home']){
      const feeder=byId.get(game[side+'_source']);
      if(feeder)visit(feeder);
    }
    ordered.push(game);
  }
  games.forEach(visit);
  return ordered;
}

function playoffOptions(game,winners){
  return ['away','home'].filter(side=>!game.winner||game.winner===side).map(side=>{
    const team=game[side+'_source']?winners.get(game[side+'_source']):game[side];
    return {side,team,label:team?team+' wins':'Winner to be determined'};
  });
}

export function bracketOutlook(games,picks){
  const playoff=bracketOrder(games.filter(game=>game.section===playoffSection));
  const saved=new Map(picks.map(pick=>[pick.game,pick]));
  const best=new Map();
  const winners=new Map();
  function run(index,points){
    if(index===playoff.length){
      return points;
    }
    const game=playoff[index],pick=saved.get(game.id);
    const options=playoffOptions(game,winners);
    let max=0;
    for(const option of options){
      winners.set(game.id,option.team);
      const correct=option.team&&pick&&(pick.team?pick.team===option.team:pick.side===option.side);
      const result=run(index+1,points+(correct?2:0));
      max=Math.max(max,result);
      if(!game.winner&&option.team){
        const teams=best.get(game.id)||new Map();
        teams.set(option.team,Math.max(teams.get(option.team)??0,result));
        best.set(game.id,teams);
      }
    }
    return max;
  }
  if(playoff.length<=12)run(0,0);
  return best;
}

const sides=['away','home'];
const compareLine=(value,line)=>value===line?'push':value>line?'over':'under';

export function bowlOptions(game){
  const choices=sides.filter(side=>!game.winner||game.winner===side);
  if(game.home_spread!=null){
    const possible=new Set();
    for(let margin=-500;margin<=500;margin++){
      if(margin===0||(game.winner&&(margin>0?'home':'away')!==game.winner))continue;
      const spread=compareLine(margin+game.home_spread,0);
      possible.add(spread==='over'?'home':spread==='under'?'away':'push');
    }
    return [...possible].map(side=>{
      const line=side==='home'?game.home_spread:-game.home_spread;
      return {side,label:side==='push'?'The spread pushes':line===0?game[side]+' wins':game[side]+' covers the spread'};
    });
  }
  const totals=[];
  if(game.total_line!=null){
    if(game.total_line>1)totals.push('under');
    if(Number.isInteger(game.total_line)&&game.total_line>=1&&game.total_line<=999)totals.push('push');
    if(game.total_line<999)totals.push('over');
  }
  return choices.flatMap(side=>(totals.length?totals:[null]).map(total=>({side,total,
    label:game[side]+' wins'+(total==='push'?' and the total pushes':total?' and the total goes '+total+' '+game.total_line:'')
  })));
}

function pickScores(pick,option,bracket){
  if(!pick)return 0;
  if(pick.kind==='total')return option.total===pick.side?1:0;
  return (bracket&&pick.team?option.team===pick.team:option.side===pick.side)?2:0;
}

export function rivalPickDifferences(games,slots,own,rival,example){
  const market=pick=>pick.game+':'+pick.kind;
  const ownPicks=new Map(own.picks.map(pick=>[market(pick),pick]));
  const rivalPicks=new Map(rival.picks.map(pick=>[market(pick),pick]));
  const outcomes=new Map((example?.path||[]).map(item=>[item.game.id,item.option]));
  const label=(game,pick,bracket)=>{
    if(!pick)return 'No pick';
    if(pick.kind==='total')return (pick.side==='over'?'Over ':'Under ')+game.total_line;
    const team=pick.team||slots[game.id]?.[pick.side]?.actual||game[pick.side]||
      (pick.side==='away'?'Away slot':'Home slot');
    if(bracket||game.home_spread==null)return team;
    const spread=pick.side==='home'?game.home_spread:-game.home_spread;
    return spread?team+' '+(spread>0?'+'+spread:spread):team+' to win';
  };
  return games.filter(game=>!game.winner).flatMap(game=>{
    const bracket=game.section===playoffSection;
    return ['team','total'].flatMap(kind=>{
      const id=game.id+':'+kind;
      const a=ownPicks.get(id),b=rivalPicks.get(id);
      const yours=label(game,a,bracket),theirs=label(game,b,bracket);
      if(yours===theirs)return [];
      const option=outcomes.get(game.id);
      return [{game:game.bowl+(kind==='total'?' · Total':''),yours,theirs,
        swing:option?pickScores(a,option,bracket)-pickScores(b,option,bracket):null}];
    });
  });
}

function championshipTotals(game,entries){
  if(!game)return [{score:null,from:null,to:null,weight:1}];
  if(game.away_score!=null&&game.home_score!=null){
    const score=game.away_score+game.home_score;
    return [{score,from:score,to:score,weight:1}];
  }
  const guesses=[...new Set(entries.map(entry=>entry.guess).filter(guess=>guess!=null))].sort((a,b)=>a-b);
  if(guesses.length<2)return [{score:guessCenter(guesses),from:1,to:999,weight:1}];
  const cuts=new Set([1,1000]);
  for(let i=0;i<guesses.length;i++)for(const other of guesses.slice(i+1)){
    const midpoint=(guesses[i]+other)/2;
    for(const cut of [Math.ceil(midpoint),Math.floor(midpoint)+1])if(cut>1&&cut<1000)cuts.add(cut);
  }
  const boundaries=[...cuts].sort((a,b)=>a-b);
  const center=guessCenter(guesses);
  return boundaries.slice(0,-1).map((from,i)=>{
    const to=boundaries[i+1]-1;
    let weight=0;
    for(let score=from;score<=to;score++)weight+=Math.exp(-Math.abs(score-center)/14);
    return {score:from,from,to,weight};
  });
}

function guessCenter(guesses){
  return Math.max(1,Math.min(999,guesses[Math.floor(guesses.length/2)]??55));
}

// Exact when the remaining tree is small. Larger trees use a reproducible sample.
export function leagueOutlook(games,entries){
  const eligible=entries.filter(entry=>entry.eligible);
  if(!eligible.length)return new Map();
  const indexById=new Map(eligible.map((entry,index)=>[entry.id,index]));
  const byGame=new Map();
  for(const [index,entry] of eligible.entries())for(const pick of entry.picks){
    const rows=byGame.get(pick.game)||[];
    rows.push({...pick,index});
    byGame.set(pick.game,rows);
  }
  const playoff=bracketOrder(games.filter(game=>game.section===playoffSection));
  const bowls=games.filter(game=>game.section!==playoffSection&&byGame.has(game.id)&&
    (!game.winner||((game.home_spread!=null||game.total_line!=null)&&(game.away_score==null||game.home_score==null))));
  const steps=[...bowls,...playoff].map(game=>{
    const bracket=game.section===playoffSection;
    const options=bracket?null:bowlOptions(game);
    const picks=(byGame.get(game.id)||[]).filter(pick=>!game.winner||
      (!bracket&&(game.home_spread!=null||pick.kind==='total')));
    return {game,bracket,options,picks};
  });
  const championship=playoff.find(game=>game.championship);
  const totals=championshipTotals(championship,eligible);
  const totalWeight=totals.reduce((sum,total)=>sum+total.weight,0);
  const combinations=steps.reduce((count,step)=>count*(step.options?.length??(step.game.winner?1:2)),totals.length);
  const exact=combinations<=12000;
  const points=eligible.map(entry=>entry.points);
  const winners=new Map(), path=[];
  const all=new Map();
  const results=eligible.map(()=>({wins:0,possible:false,always:true,tied:false,choices:new Map(),ranges:new Set(),example:null}));
  let mass=0;
  function finish(total,weight){
    mass+=weight;
    const high=Math.max(...points);
    const error=(entry)=>total.score==null||entry.guess==null?Infinity:Math.abs(entry.guess-total.score);
    const tied=eligible.map((entry,index)=>({index,error:error(entry)})).filter(item=>points[item.index]===high);
    const best=Math.min(...tied.map(item=>item.error));
    const first=tied.filter(item=>item.error===best);
    for(const [i,result] of results.entries()){
      const won=first.length===1&&first[0].index===i;
      if(!won){
        result.always=false;
        if(first.some(item=>item.index===i))result.tied=true;
        continue;
      }
      result.possible=true;
      result.wins+=weight;
      if(!exact)continue;
      result.ranges.add(total);
      if(!result.example)result.example={path:[...path],total,points:points[i]};
      for(const item of path){
        const seen=result.choices.get(item.game.id)||new Set();
        seen.add(item.label);
        result.choices.set(item.game.id,seen);
      }
    }
  }
  function apply(step,option,sign){
    for(const pick of step.picks){
      points[pick.index]+=sign*pickScores(pick,option,step.bracket);
    }
  }
  function optionsFor(step){
    return step.options||playoffOptions(step.game,winners);
  }
  function choose(step,option){
    if(step.bracket)winners.set(step.game.id,option.team);
    if(!step.game.winner||step.options){
      const item={game:step.game,label:option.label,option};
      path.push(item);
      if(exact){
        const seen=all.get(step.game.id)||new Set();
        seen.add(item.label);
        all.set(step.game.id,seen);
      }
    }
  }
  function enumerate(i,weight){
    if(i===steps.length){
      for(const total of totals)finish(total,weight*total.weight/totalWeight);
      return;
    }
    const step=steps[i],choices=optionsFor(step);
    for(const option of choices){
      const depth=path.length;
      choose(step,option);
      apply(step,option,1);
      enumerate(i+1,weight/choices.length);
      apply(step,option,-1);
      path.length=depth;
    }
  }
  if(exact)enumerate(0,1);
  else{
    let seed=1943;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    for(let i=0;i<1600;i++){
      for(const [j,entry] of eligible.entries())points[j]=entry.points;
      path.length=0;
      for(const step of steps){
        const choices=optionsFor(step),option=choices[Math.floor(random()*choices.length)];
        choose(step,option);
        apply(step,option,1);
      }
      let needle=random()*totalWeight;
      finish(totals.find(total=>(needle-=total.weight)<0)||totals.at(-1),1);
    }
  }
  return new Map(eligible.map(entry=>{
    const result=results[indexById.get(entry.id)];
    const opponents=eligible.filter(other=>other!==entry);
    const leader=Math.max(0,...opponents.map(other=>other.points));
    const impossible=entry.points+entry.remaining<leader||(exact&&!result.possible);
    const clinched=opponents.every(other=>entry.points>other.points+other.remaining)||(exact&&result.always);
    const requirements=exact&&result.possible?[...result.choices].flatMap(([id,labels])=>{
      if(labels.size!==1||all.get(id).size===1)return [];
      return [{game:steps.find(step=>step.game.id===id).game.bowl,label:[...labels][0]}];
    }):[];
    return [entry.id,{impossible,clinched,tied:exact&&result.tied,estimate:mass?result.wins/mass:0,
      requirements,example:result.example,leader,exact,
      scoreRanges:exact&&result.ranges.size<totals.length?totals.filter(total=>result.ranges.has(total)):[]}];
  }));
}
