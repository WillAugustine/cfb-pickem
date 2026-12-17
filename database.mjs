import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync} from 'node:fs';
mkdirSync('data',{recursive:true});
export const db=new DatabaseSync('data/pickem.sqlite');
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
try {
  const version=db.prepare('PRAGMA user_version').get().user_version;
  if(version<1){
    db.exec(readFileSync('drizzle/0000_field.sql','utf8'));
    db.exec('PRAGMA user_version=1');
  }
  if(version<2){
    db.exec(readFileSync('drizzle/0001_league_sheets.sql','utf8'));
    db.exec('PRAGMA user_version=2');
  }
  if(version<3){
    db.exec(readFileSync('drizzle/0002_sheet_scoring.sql','utf8'));
    db.exec('PRAGMA user_version=3');
  }
  if(version<4){
    db.exec(readFileSync('drizzle/0003_game_details.sql','utf8'));
    db.exec('PRAGMA user_version=4');
  }
  if(version<5){
    db.exec(readFileSync('drizzle/0004_moneyline.sql','utf8'));
    db.exec('PRAGMA user_version=5');
  }
  if(version<6){
    db.exec(readFileSync('drizzle/0005_playoff_seeds.sql','utf8'));
    db.exec('PRAGMA user_version=6');
  }
  if(version<7){
    db.exec(readFileSync('drizzle/0006_sheet_payment.sql','utf8'));
    db.exec('PRAGMA user_version=7');
  }
  if(version<8){
    db.exec(readFileSync('drizzle/0007_removed_kickoff.sql','utf8'));
    db.exec('PRAGMA user_version=8');
  }
  if(version<9){
    db.exec(readFileSync('drizzle/0008_participants.sql','utf8'));
    db.exec('PRAGMA user_version=9');
  }
  if(version<10){
    db.exec(readFileSync('drizzle/0009_bracket_team_stats.sql','utf8'));
    db.exec('PRAGMA user_version=10');
  }
  if(version<11){
    db.exec(readFileSync('drizzle/0010_league_email_updates.sql','utf8'));
    db.exec('PRAGMA user_version=11');
  }
  if(version<12){
    db.exec(readFileSync('drizzle/0011_game_live_scores.sql','utf8'));
    db.exec('PRAGMA user_version=12');
  }
  db.exec('COMMIT');
} catch(error){db.exec('ROLLBACK');throw error}
export const DB={prepare(sql){
  return {bind(...args){return {
    first:()=>db.prepare(sql).get(...args),
    all:()=>({results:db.prepare(sql).all(...args)}),
    run:()=>({meta:{changes:db.prepare(sql).run(...args).changes}})
  }}}
},batch(statements){
  db.exec('BEGIN IMMEDIATE');
  try {const rows=statements.map(s=>s.run());db.exec('COMMIT');return rows}
  catch(e){db.exec('ROLLBACK');throw e}
}};
