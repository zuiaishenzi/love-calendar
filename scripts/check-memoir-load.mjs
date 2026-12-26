// Isolated HTTP benchmark. Media here is a size fixture, not a playable video.
import {createApplication} from '../server.mjs';
import {hash} from '../accounts.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
const dir=mkdtempSync(join(tmpdir(),'memoir-load-'));
Object.assign(process.env,{USER1_NAME:'left',USER2_NAME:'right',USER1_PASSWORD:'mock-password',USER2_PASSWORD:'mock-password'});
const {db,server}=createApplication({dataDir:dir});
try{
 for(const id of [1,2])db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(hash(String(id).repeat(64)),id,Date.now()+600000);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;process.env.APP_ORIGIN=origin;
 const call=async(id,path,input)=>{
  const res=await fetch(origin+path,{method:input?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'session='+String(id).repeat(64)},body:JSON.stringify(input)});
  assert.equal(res.status<300,true,path+' '+res.status);
  return res.json();
 };
 const base='/api/memoir/exports';
 const options={scope:'all',theme:'story',formats:['html']};
 async function run(id){
  const {version}=await call(id,base+'/preview',options);
  const {id:job}=await call(id,base,{...options,version});
  for(let i=0;i<400;i++){
   const s=await call(id,base+'/'+job);
   if(s.phase==='done')return s.size;
   assert.notEqual(s.phase,'failed',s.error);
   await wait(20);
  }
  assert.fail('timeout');
 }
 const put=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,?,'',1,1,1)");
 const view=db.prepare("INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,1,?,1)");
 let n=0;
 for(const count of [100,1000]){
  db.transaction(()=>{for(;n<count;n++){
   const id=put.run(new Date(Date.UTC(2020,0,n+1)).toISOString().slice(0,10),'散步 '+n).lastInsertRowid;
   view.run(id,'晴天的回忆。'.repeat(24));
  }})();
  const start=performance.now(),bytes=await run(1);
  console.log(count,bytes,Math.round(performance.now()-start)+'ms');
 }
 db.prepare("INSERT INTO memory_attachments VALUES('media',1,1,'海.mp4','video','video/mp4',zeroblob(?))").run(30*1024*1024);
 const timings=[];
 async function measure(){
  const start=performance.now();await call(1,'/api/calendar?month=2026-06');timings.push(performance.now()-start);
 }
 function p95(){return Math.round(timings.sort((a,b)=>a-b)[Math.floor(timings.length*.95)]*10)/10;}
 for(let i=0;i<40;i++)await measure();
 const idle=p95();timings.length=0;
 let busy=true,peak=process.memoryUsage().rss;
 const probes=(async()=>{while(busy){await measure();peak=Math.max(peak,process.memoryUsage().rss);await wait(4);}})();
 const begin=performance.now();
 try{
  const results=await Promise.all([run(1),run(2)]);
  for(const size of results)assert.ok(size>40*1024*1024&&size<45*1024*1024);
  console.log('simultaneous',results,Math.round(performance.now()-begin)+'ms');
 }finally{busy=false;await probes;}
 console.log({idleP95ms:idle,loadedP95ms:p95(),requests:timings.length,peakProcessMiB:Math.round(peak/1048576)});
 if(process.argv.includes('--idle')){
  await wait(17500);
  global.gc?.();
  console.log('Idle after reader timeout, MiB',Math.round(process.memoryUsage().rss/1048576));
 }
}finally{server.closeAllConnections();server.close();db.close();rmSync(dir,{recursive:true,force:true});}
