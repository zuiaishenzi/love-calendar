import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {ZipReader,Uint8ArrayReader,TextWriter} from '@zip.js/zip.js';
import {audioState} from './memoir-content.mjs';
import {createApplication} from './server.mjs';

test('纪念册按年导出、归属、只读、转义、过期清单与加密书架',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'book-test-'));
 const {server,db}=createApplication({dataDir:dir});
 t.after(()=>{server.closeAllConnections();server.close();db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec("INSERT INTO ledgers(id,code) VALUES(91,'BOOKTEST')");
 for(const id of [91,92])db.prepare('INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(?,?,?,?,91,?)').run(id,'reader'+id,'x','s',id-90);
 const {hash}=await import('./accounts.mjs');
 for(const id of [91,92])db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(hash(String(id).repeat(32)),id,Date.now()+600000);
 for(const year of [2025,2026]){
  const id=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,?,'',91,1,91)").run(year+'-06-17','<script>'+year).lastInsertRowid;
  db.prepare("INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,91,'海边',1)").run(id);
 }
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const call=(path='',data,id=91)=>fetch(origin+'/api/memoir/exports'+path,{method:data?'POST':'GET',headers:{Origin:origin,Cookie:'session='+String(id).repeat(32),'Content-Type':'application/json'},body:JSON.stringify(data)});
 const options={scope:'year',years:['2026','2025'],theme:'letter',formats:['html']};
 const preview=await (await call('/preview',options)).json();
 assert.equal(preview.volumes,2);
 assert.equal((await call('/preview',{...options,years:['2010']})).status,400);
 assert.equal((await call('/preview',{...options,paperSize:'A3'})).status,400);
 assert.equal((await call('/preview',{...options,theme:'__proto__'})).status,400);
 const input={...options,version:preview.version,password:'test-2026'};
 db.exec("UPDATE memories SET updated=2 WHERE ledger_id=91");
 assert.equal((await call('',input)).status,409);
 db.prepare("UPDATE ledgers SET delete_at=?,delete_kind='ledger' WHERE id=91").run(Date.now()+86400000);
 async function download(options){
  const plan=await (await call('/preview',options)).json();
  const request={...options,version:plan.version,token:crypto.randomUUID()};
  const result=await (await call('',request)).json();
  assert.equal((await (await call('',request)).json()).id,result.id);
  assert.ok(result.id,JSON.stringify(result));
  const path='/'+result.id;
  assert.equal((await call(path,undefined,92)).status,404);
  for(let n=0;n<150;n++){
   const state=await (await call(path)).json();
   assert.notEqual(state.phase,'failed',state.error);
   if(state.phase==='done')return call(path+'/file');
   await wait(50);
  }
  assert.fail('导出超时');
 }
 const zip=await download(input);
 assert.equal(zip.headers.get('content-type'),'application/zip');
 const reader=new ZipReader(new Uint8ArrayReader(new Uint8Array(await zip.arrayBuffer())),{useWebWorkers:false});
 const entries=await reader.getEntries();
 assert.equal(entries.length,3);
 await assert.rejects(entries[0].getData(new TextWriter(),{password:'incorrect'}));
 for(const e of entries){
  assert.ok(e.encrypted);
  const value=await e.getData(new TextWriter(),{password:input.password});
  if(e.filename==='打开书架.html'){assert.match(value,/2025/);assert.match(value,/2026/);}
  else{assert.match(value,/&lt;script&gt;/);assert.ok(value.includes('海边'));assert.ok(!value.includes(e.filename.includes('2025')?'&lt;script&gt;2026':'&lt;script&gt;2025'));}
 }
 await reader.close();
 const cancelled=await (await call('',{...options,version:(await (await call('/preview',options)).json()).version})).json();
 const taskPath='/'+cancelled.id;
 const res=await fetch(origin+'/api/memoir/exports'+taskPath,{method:'DELETE',headers:{Origin:origin,Cookie:'session='+String(91).repeat(32),'Content-Type':'application/json'}});
 assert.equal(res.status,200);
 assert.equal((await call(taskPath+'/file')).status,404);
 const file=await download({...options,scope:'all'});
 assert.match(file.headers.get('content-type'),/text\/html/);
 const html=await file.text();assert.match(html,/&lt;script&gt;2025/);assert.match(html,/&lt;script&gt;2026/);
});

test('聊天语音按当前用户的可见性复用转写，撤回后不再显示',t=>{
 const dir=mkdtempSync(join(tmpdir(),'book-voice-'));
 const {server,db}=createApplication({dataDir:dir});
 t.after(()=>{server.close();db.close();rmSync(dir,{recursive:true,force:true});});
 db.exec(`INSERT INTO ledgers(id,code) VALUES(91,'BOOKTEST');
 INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(91,'A','x','s',91,1),(92,'B','x','s',91,2);
 INSERT INTO chat_messages(id,ledger_id,sender,kind,created) VALUES(20,91,91,'audio',1);
 INSERT INTO chat_transcriptions VALUES(20,91,'一起听海');
 INSERT INTO chat_transcription_visibility VALUES(20,92,1);`);
 const voice={table:'memory_chat_messages',id:'saved',source_message:20};
 const read=id=>audioState(db,{id,ledger_id:91},voice);
 assert.deepEqual(read(91),{state:'cached',text:'一起听海'});
 assert.deepEqual(read(92),{state:'hidden'});
 db.exec('UPDATE chat_messages SET retracted_at=2 WHERE id=20');
 assert.deepEqual(read(91),{state:'hidden'});
 voice.source_message=null;
 assert.deepEqual(read(91),{state:'legacy'});
});
