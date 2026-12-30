import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const files={'/':'index.html','/app.js':'app.js','/outlook.js':'outlook.js','/style.css':'style.css','/favicon.svg':'favicon.svg'};
export const assets=Object.fromEntries(Object.entries(files).map(([url,file])=>[url,readFileSync('web/'+file,'utf8')]));
assets['/fonts/Graduate-Regular.ttf']=readFileSync('web/fonts/Graduate-Regular.ttf','base64');
assets['/fonts/OFL.txt']=readFileSync('web/fonts/OFL.txt','utf8');
mkdirSync('dist/server',{recursive:true});
const handler=stripTypeScriptTypes(['scoring.ts','cfbd.ts','score-sync.ts','handler.ts'].map(file=>readFileSync(file,'utf8')).join('\n'));
writeFileSync('dist/server/index.js','const assets='+JSON.stringify(assets)+';\n'+handler);
