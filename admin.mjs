import {db} from './database.mjs';
const user=process.argv[2];
if(!user || !db.prepare('UPDATE users SET admin=1 WHERE name=?').run(user).changes){
  console.error('Create your account in the site first, then run npm run admin -- "Your username".');
  process.exitCode=1;
} else console.log('Admin access enabled for '+user);
