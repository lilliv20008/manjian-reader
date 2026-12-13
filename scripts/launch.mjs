import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const port=Number(process.env.PORT||4318);
const url='http://localhost:'+port;
async function running(){try{const r=await fetch(url+'/health',{signal:AbortSignal.timeout(600)});const data=await r.json();return data.ok&&data.name==='漫间';}catch{return false;}}
function open(){if(process.env.MANJIAN_NO_OPEN)return;if(process.platform==='win32')spawn('cmd',['/c','start','',url],{shell:false,windowsHide:true,stdio:'ignore'}).unref();else if(process.platform==='darwin')spawn('open',[url],{stdio:'ignore'}).unref();else spawn('xdg-open',[url],{stdio:'ignore'}).unref();}
if(await running()){console.log('漫间已运行：'+url);open();}else{
 const child=spawn(process.execPath,['server.mjs'],{cwd:root,stdio:'inherit',env:process.env});
 let opened=false,attempts=0;
 const timer=setInterval(async()=>{attempts++;if(await running()){if(!opened){opened=true;open();}clearInterval(timer);}else if(attempts>=30)clearInterval(timer);},400);
 child.on('exit',code=>{clearInterval(timer);process.exitCode=code||0;});
 child.on('error',error=>{clearInterval(timer);console.error(error.message);process.exitCode=1;});
 process.on('SIGINT',()=>child.kill('SIGINT'));process.on('SIGTERM',()=>child.kill('SIGTERM'));
}
