import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p=>fs.existsSync(p));
const profile = path.join(process.env.TEMP||'.', 'mq-'+Date.now());
const log = fs.openSync('build/mq.log','w');
const child = spawn(chrome, ['--headless=new','--remote-debugging-port=9699','--no-first-run','--no-sandbox','--disable-gpu','--disable-background-timer-throttling','--user-data-dir='+profile,'about:blank'],{stdio:['ignore',log,log]});
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
await sleep(2200);
const list = await (await fetch('http://127.0.0.1:9699/json/list')).json();
const page = list.find(t=>t.type==='page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pending=new Map();
ws.addEventListener('message',e=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id);}});
await new Promise(r=>ws.addEventListener('open',r));
const send=(method,params={})=>new Promise(res=>{const i=++id;pending.set(i,res);ws.send(JSON.stringify({id:i,method,params}));});
const ev=async(ex)=>{const r=await send('Runtime.evaluate',{expression:ex,returnByValue:true,awaitPromise:true}); return r.result?.result?.value;};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
await send('Page.navigate',{url:'http://127.0.0.1:8099/'}); await sleep(2600);
console.log(await ev(`JSON.stringify({
  coarse: matchMedia('(pointer: coarse)').matches,
  fine: matchMedia('(pointer: fine)').matches,
  anyCoarse: matchMedia('(any-pointer: coarse)').matches,
  hoverNone: matchMedia('(hover: none)').matches,
  maxTouchPoints: navigator.maxTouchPoints,
  innerW: innerWidth, innerH: innerHeight,
  landscapePhone: matchMedia('(orientation: landscape) and (max-height: 460px)').matches,
  showPad: window.__gbSettings ? window.__gbSettings.showPad : 'n/a'
})`));
ws.close(); child.kill(); process.exit(0);