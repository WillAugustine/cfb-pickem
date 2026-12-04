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

// Historical fixture based on the official 2025-26 CFP bracket. Preview only.
function historicalBracket(){
  const fixed=(school:string,seed:number)=>({school,seed,source:null});
  const winner=(source:string)=>({school:'',seed:null,source});
  const game=(id:string,round:string,bowl:string,slots:unknown[])=>({
    id,round,bowl,slots,kickoff:null,championship:id==='final',location:''
  });
  return [
    game('r1','First round','First round', [fixed('Alabama',9),fixed('Oklahoma',8)]),
    game('r2','First round','First round', [fixed('Miami',10),fixed('Texas A&M',7)]),
    game('r3','First round','First round', [fixed('Tulane',11),fixed('Ole Miss',6)]),
    game('r4','First round','First round', [fixed('James Madison',12),fixed('Oregon',5)]),
    game('q1','Quarterfinals','Rose Bowl',[winner('r1'),fixed('Indiana',1)]),
    game('q2','Quarterfinals','Cotton Bowl',[winner('r2'),fixed('Ohio State',2)]),
    game('q3','Quarterfinals','Sugar Bowl',[winner('r3'),fixed('Georgia',3)]),
    game('q4','Quarterfinals','Orange Bowl',[winner('r4'),fixed('Texas Tech',4)]),
    game('s1','Semifinals','Peach Bowl',[winner('q1'),winner('q4')]),
    game('s2','Semifinals','Fiesta Bowl',[winner('q2'),winner('q3')]),
    game('final','Championship','National Championship',[winner('s1'),winner('s2')])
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
