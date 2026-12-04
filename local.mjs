import './build.mjs';
import {createServer} from 'node:http';
const {default:worker}=await import('./dist/server/index.js');
import {DB} from './database.mjs';
const port=Number(process.env.PORT||3000);
createServer(async(req,res)=>{
  try{
    let size=0;const chunks=[];
    for await(const chunk of req){size+=chunk.length;if(size>8192){res.writeHead(413).end();return}chunks.push(chunk)}
    const origin=process.env.PUBLIC_ORIGIN||('http://'+req.headers.host);
    const request=new Request(origin+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined});
    const response=await worker.fetch(request,{DB,ADMIN_SETUP_KEY:process.env.ADMIN_SETUP_KEY,
      SPORTS_API_KEY:process.env.SPORTS_API_KEY,CFBD_API_KEY:process.env.CFBD_API_KEY,
      PAYMENT_MAIL_ADDRESS:process.env.PAYMENT_MAIL_ADDRESS,PAYMENT_VENMO_LAST4:process.env.PAYMENT_VENMO_LAST4});
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500).end('Request failed')}
}).listen(port,process.env.HOST||'127.0.0.1',()=>console.log('Local: http://localhost:'+port));
