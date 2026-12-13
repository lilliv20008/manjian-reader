import {readFile, writeFile} from 'node:fs/promises';
const src = await readFile('server.mjs', 'utf8');
let t = src;
// 1) assets root: app.mjs 位于 src/，root 仍指向工程根
t = t.replace("const root=fileURLToPath(new URL('.',import.meta.url));", "const root=fileURLToPath(new URL('../',import.meta.url));");
// 2) 去掉 listen 块与信号处理，改为导出
const listenStart = t.indexOf("const server=app.listen(");
const listenEnd = t.indexOf("// Keep the disk cache bounded.");
if (listenStart < 0 || listenEnd < 0) throw new Error('anchor not found');
t = t.slice(0, listenStart) + t.slice(listenEnd);
t = t.replace("const port=Number(process.env.PORT||4318);\n", "");
t = t.replace("import os from 'node:os';\n", "");
// 3) 追加导出（放在文件末尾，静态导入已提升，安全）
t = t.trimEnd() + "\n\nexport {app};\nexport const imageCacheDir = imageDir;\nexport async function shutdown(){await sourceService.close?.();}\nexport default app;\n";
await writeFile('src/app.mjs', t);
const thin = `import {app, shutdown} from './src/app.mjs';

const port=Number(process.env.PORT||4318);
const server=app.listen(port,'0.0.0.0',async ()=>{
 console.log('漫间漫画阅读器 http://localhost:'+port);
 const os=await import('node:os');
 for(const entries of Object.values(os.networkInterfaces()))for(const entry of entries||[])if(entry.family==='IPv4'&&!entry.internal)console.log('手机同一 Wi-Fi: http://'+entry.address+':'+port);
});
const close=async()=>{server.close();await shutdown();process.exit(0);};
process.on('SIGINT',close);process.on('SIGTERM',close);
`;
await writeFile('server.mjs', thin);
console.log('split done');
