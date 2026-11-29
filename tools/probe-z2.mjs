import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
const profile = path.join(process.env.TEMP||'.', 'z2-'+Date.now());
const log = fs.openSync('build/z2.log','w');
const child = spawn(chrome, ['--headless=new','--remote-debugging-port=9799','--no-first-run','--no-sandbox','--disable-gpu','--disable-background-timer-throttling','--user-data-dir='+profile,'about:blank'],{stdio:['ignore',log,log]});
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9799/json/list')).json();
const page = list.find(t=>t.type==='page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pending=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}});
await new Promise(r=>ws.addEventListener('open',r));
const send=(method,params={})=>new Promise(res=>{const i=++id;pending.set(i,res);ws.send(JSON.stringify({id:i,method,params}));});
const ev=async(ex)=>{const r=await send('Runtime.evaluate',{expression:ex,returnByValue:true,awaitPromise:true}); return r.result?.result?.value;};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
await send('Page.navigate',{url:'http://127.0.0.1:8099/'}); await sleep(2600);
await ev(`document.getElementById('btn-menu').click(); true`);
await sleep(500);
console.log(await ev(`JSON.stringify((()=>{
  const b=document.getElementById('side-backdrop'); const cs=getComputedStyle(b); const r=b.getBoundingClientRect();
  const s=document.getElementById('side'); const sr=s.getBoundingClientRect();
  return { backdrop:{display:cs.display, z:cs.zIndex, rect:[Math.round(r.width),Math.round(r.height)], bg:cs.backgroundColor},
           side:{z:getComputedStyle(s).zIndex, top:Math.round(sr.top), h:Math.round(sr.height)},
           bodyOpen: document.body.classList.contains('side-open') };
})())`));
const shot = await send('Page.captureScreenshot',{format:'png'});
fs.writeFileSync('build/drawer-real-open.png', Buffer.from(shot.result.data,'base64'));
ws.close(); child.kill(); process.exit(0);