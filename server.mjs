import {app, shutdown} from './src/app.mjs';

const port=Number(process.env.PORT||4318);
const server=app.listen(port,'0.0.0.0',async ()=>{
 console.log('漫间漫画阅读器 http://localhost:'+port);
 const os=await import('node:os');
 for(const entries of Object.values(os.networkInterfaces()))for(const entry of entries||[])if(entry.family==='IPv4'&&!entry.internal)console.log('手机同一 Wi-Fi: http://'+entry.address+':'+port);
});
const close=async()=>{server.close();await shutdown();process.exit(0);};
process.on('SIGINT',close);process.on('SIGTERM',close);
