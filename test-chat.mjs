import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {scryptSync,createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {createApplication} from './server.mjs';
import {chatService} from './chat.mjs';
import {openDatabase} from './db.mjs';
import {createRealtime} from './realtime.mjs';
import {EventEmitter} from 'node:events';
import {memoryAttachments} from './media.mjs';

test('多选点击消息行、头像或语音按钮只切换勾选，复选框不重复切换，保存与长按受保护',()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),start=source.indexOf('function chatSelectableRow('),end=source.indexOf('function renderChat',start),handlers={};
 const context={chatLongPressed:false},attach=runInNewContext(source.slice(start,end)+';chatSelectableRow',context),wrap={addEventListener(type,fn){handlers[type]=fn;}},check={checked:false,disabled:false,onchange(){this.changes=(this.changes||0)+1;}};attach(wrap,check);
 const event=target=>({target,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}});
 const click=event({tag:'voice-button'});handlers.click(click);assert.equal(check.checked,true);assert.equal(click.prevented,true);assert.equal(click.stopped,true);
 handlers.click(event({tag:'avatar'}));assert.equal(check.checked,false);handlers.click(event(check));assert.equal(check.changes,2);
 check.disabled=true;handlers.click(event(wrap));assert.equal(check.changes,2);check.disabled=false;context.chatLongPressed=true;handlers.click(event(wrap));assert.equal(check.changes,2);assert.equal(context.chatLongPressed,false);
 handlers.keydown({...event(wrap),key:'Enter'});assert.equal(check.checked,true);
});

test('旧语音无时长且媒体时长为Infinity时自动解码秒数，并复用缓存',async()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),start=source.indexOf('const voiceDurations='),end=source.indexOf('function memoryAttachment',start);let fetched=0,closed=0;
 const make=tag=>({tag,children:[],events:{},duration:Infinity,paused:true,classList:{toggle(){}},append(...nodes){this.children.push(...nodes);},setAttribute(){},addEventListener(k,fn){this.events[k]=fn;}});
 const context={activeVoiceAudio:null,Map,Promise,Number,Math,el:(tag,text)=>Object.assign(make(tag),{textContent:text}),fetch:async()=>{fetched++;return {ok:true,arrayBuffer:async()=>new ArrayBuffer(8)};},window:{AudioContext:class{async decodeAudioData(){return {duration:3.4};}async close(){closed++;}}}};
 const controls=runInNewContext(source.slice(start,end)+';({voiceMessage,resolveVoiceDuration})',context),first=controls.voiceMessage('/legacy'),second=controls.voiceMessage('/legacy');
 assert.equal(first.children[0].children[2].textContent,'…″');first.children[1].events.loadedmetadata();await controls.resolveVoiceDuration('/legacy');await Promise.resolve();assert.equal(first.children[0].children[2].textContent,'4″');assert.equal(second.children[0].children[2].textContent,'4″');assert.equal(fetched,1);assert.equal(closed,1);
});

test('语音气泡点击播放与暂停，互斥播放，元数据更新时长',async()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),start=source.indexOf('function voiceMessage('),end=source.indexOf('function memoryAttachment',start);
 const make=tag=>({tag,children:[],events:{},attributes:{},paused:true,duration:3,classList:{toggle(){}},append(...nodes){this.children.push(...nodes);},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,fn){this.events[k]=fn;},async play(){this.paused=false;this.events.play();},pause(){this.paused=true;this.events.pause();}});
 const context={activeVoiceAudio:null,el:(tag,text)=>Object.assign(make(tag),{textContent:text}),Math,Number,$:()=>({})},create=runInNewContext(source.slice(start,end)+';voiceMessage',context),first=create('/first',2),second=create('/second',5),[button,audio]=first.children;
 audio.events.loadedmetadata();assert.equal(button.children[2].textContent,'3″');await button.onclick();assert.equal(audio.paused,false);assert.equal(button.attributes['aria-pressed'],'true');await second.children[0].onclick();assert.equal(audio.paused,true);assert.equal(second.children[1].paused,false);await second.children[0].onclick();assert.equal(second.children[1].paused,true);
});

test('回忆附件校验文件类型、文件名及单文件和总量限制',()=>{
 const mp4=Buffer.from('000000186674797069736f6d','hex'),wav=Buffer.from('524946460000000057415645','hex');
 assert.equal(memoryAttachments([{name:'片段.mp4',data:mp4.toString('base64')}])[0].kind,'video');assert.equal(memoryAttachments([{name:'语音.wav',data:wav.toString('base64')}])[0].mime,'audio/wav');
 for(const file of [{name:'bad.mp4',data:Buffer.from('<script>').toString('base64')},{name:'bad.html',data:mp4.toString('base64')},{name:'bad.wav',data:'!bad!'}])assert.throws(()=>memoryAttachments([file]),e=>e.status===400);
 const big=Buffer.alloc(20*1024*1024+1);wav.copy(big);assert.throws(()=>memoryAttachments([{name:'大音频.wav',data:big.toString('base64')}]),e=>e.status===400);
});

test('回忆视频语音上传、双方隔离、分段下载、各自编辑、导出及到期清理',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-memory-media-')),app=createApplication({dataDir:dir,mailer:{ready:false}}),{db,server}=app;seed(db);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const call=async(url,method='GET',data,cookie='',range)=>{const r=await fetch(origin+url,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json',...(range?{Range:range}:{})},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,headers:r.headers,data:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};};
 try{
  const cookies=[];for(const name of ['alice','bob','other'])cookies.push((await call('/api/login','POST',{name,password:'password-123'})).headers.get('set-cookie').split(';')[0]);const [a,b,c]=cookies;
  const bytes=Buffer.from('524946460000000057415645','hex'),base={day:'2026-10-02',title:'附件回忆',body:'',photos:[]},saved=await call('/api/memories','POST',{...base,attachments:[{name:'声音.wav',data:bytes.toString('base64')},{name:'片段.mp4',data:Buffer.from('000000186674797069736f6d','hex').toString('base64')}]},a);assert.equal(saved.status,200);const id=saved.data.id;
  let row=(await call('/api/memories?month=2026-10', 'GET',undefined,b)).data[0];assert.equal(row.perspectives[0].attachments.length,2);const attachment=row.perspectives[0].attachments[0];
  assert.equal((await call('/api/memory-attachments/'+attachment.id,'GET',undefined,c)).status,404);assert.equal((await call('/api/memory-attachments/'+attachment.id+'?download=1','GET',undefined,b)).headers.get('content-disposition').includes('attachment'),true);
  const part=await call('/api/memory-attachments/'+attachment.id,'GET',undefined,b,'bytes=0-3');assert.equal(part.status,206);assert.equal(part.data.length,4);assert.equal((await call('/api/memory-attachments/'+attachment.id,'GET',undefined,a,'bytes=99-')).status,416);
  assert.equal((await call('/api/memories','POST',{...base,id,attachments:[],keepAttachments:[]},b)).status,200);row=(await call('/api/memories?month=2026-10','GET',undefined,a)).data[0];assert.equal(row.perspectives[0].attachments.length,2);
  const exported=(await call('/api/memoir/export','GET',undefined,b)).data.toString();assert.ok(exported.includes('<video controls'));assert.ok(exported.includes('data:audio/wav;base64'));
  assert.equal((await call('/api/memories','POST',{...base,id,attachments:[{name:'bad.mp4',data:'YmFk'}],keepAttachments:[]},a)).status,400);assert.equal((await call('/api/memories?month=2026-10','GET',undefined,a)).data[0].perspectives[0].attachments.length,2);
  await call('/api/memories','POST',{...base,id,attachments:[],keepAttachments:[attachment.id]},a);assert.equal((await call('/api/memories?month=2026-10','GET',undefined,a)).data[0].perspectives[0].attachments.length,1);
  db.prepare("UPDATE ledgers SET delete_at=?,delete_kind='ledger' WHERE id=1").run(Date.now()+10000);assert.equal((await call('/api/memories','POST',{...base,id},a)).status,423);assert.equal((await call('/api/memory-attachments/'+attachment.id,'GET',undefined,b)).status,200);db.exec('UPDATE ledgers SET delete_at=1 WHERE id=1');app.lifecycle.purge();assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_attachments').get().n,0);
 }finally{await new Promise(r=>server.close(r));db.close();rmSync(dir,{recursive:true,force:true});}
});

test('头像清空后同一头像可以重新绘制，重复绘制保留已有图片',()=>{
 const source=readFileSync(new URL('./public/settings.js',import.meta.url),'utf8'),start=source.indexOf('function drawAvatar('),end=source.indexOf('function menuOpen',start);
 const draw=runInNewContext(source.slice(start,end)+';drawAvatar',{avatarRevision:1,el:()=>({})}),host={dataset:{},children:[],querySelector(){return this.children[0]||null;},replaceChildren(){this.children=[];},append(img){this.children.push(img);}},user={id:2,avatar:'pair-1-2',avatar_uploaded:false};
 draw(host,user);const first=host.children[0];assert.ok(first.src);draw(host,user);assert.equal(host.children[0],first);
 host.replaceChildren();draw(host,user);assert.equal(host.children.length,1);assert.equal(host.children[0].src,first.src);
 user.avatar_uploaded=true;draw(host,user);assert.match(host.children[0].src,/\/api\/avatars\/2/);host.replaceChildren();draw(host,user);assert.equal(host.children.length,1);
});

test('在线状态同账本隔离、多窗口在线、断开与心跳超时切换离开',()=>{
 const original=Date.now;let now=100000;Date.now=()=>now;const realtime=createRealtime(req=>req.user);
 const user={id:1,ledger_id:1},peer={id:2,ledger_id:1},other={id:3,ledger_id:2};
 const connect=(id,user)=>{const req=new EventEmitter();req.user=user;realtime.connect(id,user,req,{writeHead(){},write(){},end(){}});return req;};
 try{const one=connect('peer-one',peer);connect('other',other);assert.equal(realtime.state(user).peer_online,true);assert.equal(realtime.state(other).peer_online,false);const two=connect('peer-two',peer);one.emit('close');assert.equal(realtime.state(user).peer_online,true);now+=45001;assert.equal(realtime.state(user).peer_online,false);assert.equal(realtime.touch('peer-two',user,null),false);realtime.touch('peer-two',peer,null);assert.equal(realtime.state(user).peer_online,true);two.emit('close');assert.equal(realtime.state(user).peer_online,false);}finally{realtime.close();Date.now=original;}
});

function seed(db){db.exec("INSERT INTO ledgers(id,code) VALUES(1,'CHAT1234'),(2,'OTHER123');");for(const [id,name,ledger,seat] of [[1,'alice',1,1],[2,'bob',1,2],[3,'other',2,1]])db.prepare('INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(?,?,?,?,?,?)').run(id,name,scryptSync('password-123','salt',64).toString('hex'),'salt',ledger,seat);}
test('聊天与倒序历史仅在首条、间隔五分钟或北京时间跨天时显示时间',()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),start=source.indexOf('function appendChatTime('),end=source.indexOf('const localDay=',start),markers=[];
 const append=runInNewContext(source.slice(start,end)+';appendChatTime',{Intl,Date,Math,el:(tag,text,style)=>({tag,text,style})}),list={append:marker=>markers.push(marker)},base=Date.parse('2026-10-02T12:00:00+08:00');
 append(list,base,null);append(list,base+60000,base);append(list,base+300000,base);append(list,base-60000,base);append(list,base-300000,base);
 append(list,Date.parse('2026-10-03T00:00:00+08:00'),Date.parse('2026-10-02T23:59:00+08:00'));
 assert.equal(markers.length,4);assert.ok(markers.every(m=>m.style==='chat-time-divider'));
});
test('历史检索组合筛选、北京时间边界、字面关键词、分页及账本隔离',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-chat-history-')),db=openDatabase(dir);seed(db);const service=chatService(db,()=>{});
 const insert=db.prepare('INSERT INTO chat_messages(ledger_id,sender,kind,text,created,retracted_at) VALUES(?,?,?,?,?,?)'),start=Date.parse('2026-10-02T00:00:00+08:00');
 try{
  insert.run(1,1,'text','边界前',start-1,null);insert.run(1,1,'text','Coffee 100%_你好',start,null);insert.run(1,2,'image','',start+1,null);insert.run(1,2,'audio','',start+2,null);insert.run(1,1,'text','已撤回',start+3,start+4);insert.run(1,1,'text','次日',start+86400000,null);insert.run(2,3,'text','Coffee 100%_你好',start,null);
  const query=params=>service.route({method:'GET'},null,new URL('http://local/api/chat/history?'+params),{id:1,ledger_id:1},{},()=>{});
  assert.equal((await query('from=2026-10-02&to=2026-10-02')).messages.length,3);
  assert.equal((await query('kind=image')).messages[0].kind,'image');assert.equal((await query('kind=audio')).messages.length,1);
  assert.equal((await query('from=2026-10-02&to=2026-10-02&kind=text&q=coffee')).messages.length,1);
  assert.equal((await query('q='+encodeURIComponent('%_'))).messages.length,1);assert.equal((await query('q=已撤回')).messages.length,0);
  for(const params of ['kind=bad','from=2026-02-30','from=2026-10-03&to=2026-10-02','before=-1'])await assert.rejects(query(params),e=>e.status===400);
  for(let i=0;i<55;i++)insert.run(1,1,'text','分页',start+i,null);
  const page=await query('q=分页');assert.equal(page.messages.length,50);assert.equal(page.more,true);const next=await query('q=分页&before='+page.messages.at(-1).id);assert.equal(next.messages.length,5);assert.equal(next.more,false);assert.equal(new Set([...page.messages,...next.messages].map(r=>r.id)).size,55);
 }finally{service.close();db.close();rmSync(dir,{recursive:true,force:true});}
});
test('聊天右键、触屏长按、移动取消及长按后不误触图片',()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),start=source.indexOf('function chatMessageMenu('),end=source.indexOf('function chatHeader',start),handlers={},opened=[],timers=new Map();let next=0;
 const context={$:()=>({id:'chat-dialog'}),chatPressTimer:null,chatPressStart:null,chatLongPressed:false,Math,openChatMenu:(...args)=>opened.push(args),setTimeout(fn){timers.set(++next,fn);return next;},clearTimeout(id){timers.delete(id);}};
 const attach=runInNewContext(source.slice(start,end)+';chatMessageMenu',context),card={addEventListener(type,fn){handlers[type]=fn;},getBoundingClientRect(){return {left:10,top:10};}},row={id:1};attach(card,row);
 const event={pointerType:'touch',clientX:20,clientY:30,target:{closest:()=>null},preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
 handlers.contextmenu(event);assert.equal(opened.length,1);assert.equal(event.prevented,true);
 handlers.pointerdown({...event});handlers.pointermove({...event,clientX:40});assert.equal(timers.size,0);
 handlers.pointerdown({...event});[...timers.values()][0]();assert.equal(opened.length,2);handlers.pointerup();const click={...event,prevented:false,stopped:false};handlers.click(click);assert.equal(click.prevented,true);assert.equal(click.stopped,true);
 handlers.pointerdown({...event});handlers.pointercancel();assert.equal(timers.size,0);
});
test('聊天文字、图片、语音附件只对本账本开放，支持范围播放、只读与到期清理',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-chat-')),app=createApplication({dataDir:dir,mailer:{ready:false}}),{db,server}=app;seed(db);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 async function call(url,method='GET',input,cookie='',range){const r=await fetch(origin+url,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json',...(range?{Range:range}:{})},body:input===undefined?undefined:JSON.stringify(input)});return {status:r.status,cookie:r.headers.get('set-cookie')?.split(';')[0],headers:r.headers,data:r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer())};}
 try{
  const a=(await call('/api/login','POST',{name:'alice',password:'password-123'})).cookie,b=(await call('/api/login','POST',{name:'bob',password:'password-123'})).cookie,c=(await call('/api/login','POST',{name:'other',password:'password-123'})).cookie;
  const html=(await call('/')).data.toString(),chatSource=readFileSync(new URL('./public/chat.js',import.meta.url)),digest=createHash('sha256').update(chatSource).digest('hex').slice(0,16);assert.ok(html.includes('/chat.js?v='+JSON.parse(readFileSync(new URL('./package.json',import.meta.url))).version+'-'+digest));assert.equal(chatSource.toString().includes('srcObject'),false);
  assert.equal((await call('/api/chat/messages')).status,401);
  assert.equal((await call('/api/chat/call','GET',undefined,a)).status,404);assert.equal((await call('/api/chat/call','POST',{action:'offer',sdp:'v=0'},a)).status,404);assert.equal((await call('/api/chat/config','GET',undefined,a)).status,404);
  assert.equal((await call('/api/chat/messages','POST',{kind:'text',text:'<script>想念你</script>'},a)).status,200);
  const png=await sharp({create:{width:20,height:20,channels:3,background:'#b87a90'}}).png().toBuffer();const image=(await call('/api/chat/messages','POST',{kind:'image',data:Buffer.concat([png,Buffer.alloc(20*1024*1024-png.length)]).toString('base64')},a)).data.id;
  assert.ok(Number.isSafeInteger(image));
  assert.equal((await call('/api/chat/messages','POST',{kind:'image',data:Buffer.alloc(20*1024*1024+1).toString('base64')},a)).status,400);
  const audio=(await call('/api/chat/messages','POST',{kind:'audio',duration:3,data:Buffer.from([0x1a,0x45,0xdf,0xa3,0,1,2,3]).toString('base64')},b)).data.id;
  const messages=(await call('/api/chat/messages','GET',undefined,b)).data.messages;assert.equal(messages.length,3);assert.equal(messages[0].text,'<script>想念你</script>');assert.equal(messages[2].sender,2);assert.equal(messages[2].duration,3);
  const download=await call('/api/chat/media/'+audio+'?download=1','GET',undefined,a);assert.equal(download.headers.get('content-disposition').includes('.webm'),true);assert.equal(download.data.length,8);assert.equal((await call('/api/chat/media/'+audio+'?download=1','GET',undefined,c)).status,404);
  assert.equal((await call('/api/chat/messages','GET',undefined,c)).data.messages.length,0);
  assert.equal((await call('/api/chat/media/'+image,'GET',undefined,c)).status,404);assert.equal((await call('/api/chat/media/'+image,'GET',undefined,b)).headers.get('content-type'),'image/webp');
  const ranged=await call('/api/chat/media/'+audio,'GET',undefined,a,'bytes=0-3');assert.equal(ranged.status,206);assert.equal(ranged.data.length,4);assert.equal(ranged.headers.get('content-range'),'bytes 0-3/8');
  assert.equal((await call('/api/chat/media/'+audio,'GET',undefined,b,'bytes=99-')).status,416);
  assert.equal((await call('/api/chat/messages','POST',{kind:'image',data:Buffer.from('<svg/>').toString('base64')},a)).status,400);
  assert.equal((await call('/api/chat/messages','POST',{kind:'audio',data:Buffer.from('invalid').toString('base64')},a)).status,400);
  assert.equal((await call('/api/chat/messages?before='+audio,'GET',undefined,a)).data.messages.length,2);
  assert.equal((await call('/api/chat/memory','POST',{ids:[image]},c)).status,404);
  assert.equal((await call('/api/chat/memory','POST',{ids:[image,image]},a)).status,400);
  const saved=await call('/api/chat/memory','POST',{ids:[audio,messages[0].id,image]},a);assert.equal(saved.status,200);assert.equal(saved.data.count,3);
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());assert.equal(saved.data.day,day);
  const memory=(await call('/api/memories?month='+day.slice(0,7),'GET',undefined,b)).data.find(r=>r.id===saved.data.id);assert.equal(memory.title,'今天的对话');assert.deepEqual(memory.chat_messages.map(r=>r.kind),['text','image','audio']);assert.equal(memory.chat_messages[0].name,'alice');
  const attachment=memory.chat_messages[1].id;
  assert.equal((await call('/api/memory-chat-media/'+attachment,'GET',undefined,c)).status,404);assert.equal((await call('/api/memory-chat-media/'+attachment,'GET',undefined,b)).headers.get('content-type'),'image/webp');
  db.prepare('UPDATE chat_messages SET data=? WHERE id=?').run(Buffer.from('changed'),image);assert.notDeepEqual((await call('/api/memory-chat-media/'+attachment,'GET',undefined,b)).data,Buffer.from('changed'));
  const exported=await call('/api/memoir/export','GET',undefined,b);assert.ok(exported.data.toString().includes('收藏的对话'));assert.ok(exported.data.toString().includes('&lt;script&gt;想念你&lt;/script&gt;'));assert.ok(exported.data.toString().includes('data:audio/webm;base64,'));
  assert.equal((await call('/api/chat/messages/'+image+'/retract','POST',{},b)).status,403);
  assert.equal((await call('/api/chat/messages/'+image+'/retract','POST',{},c)).status,404);
  assert.equal((await call('/api/chat/messages/'+image+'/retract','POST',{},a)).status,200);
  const retracted=(await call('/api/chat/messages','GET',undefined,b)).data;assert.ok(retracted.messages.find(r=>r.id===image).retracted_at);assert.ok(retracted.retractions.some(r=>r.id===image));assert.equal(db.prepare('SELECT data FROM chat_messages WHERE id=?').get(image).data,null);
  assert.equal((await call('/api/chat/media/'+image,'GET',undefined,b)).status,404);assert.equal((await call('/api/chat/memory','POST',{ids:[image]},a)).status,404);
  assert.equal((await call('/api/memory-chat-media/'+attachment,'GET',undefined,b)).status,200);
  db.prepare("UPDATE ledgers SET delete_at=?,delete_kind='ledger' WHERE id=1").run(Date.now()+10000);
  assert.equal((await call('/api/chat/messages','POST',{kind:'text',text:'禁止'},a)).status,423);
  assert.equal((await call('/api/chat/messages/'+audio+'/retract','POST',{},b)).status,423);
  assert.equal((await call('/api/chat/memory','POST',{ids:[image]},a)).status,423);
  assert.equal((await call('/api/chat/messages','GET',undefined,b)).status,200);
  db.prepare('UPDATE ledgers SET delete_at=1 WHERE id=1').run();app.lifecycle.purge();assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_chat_messages').get().n,0);
 }finally{await new Promise(r=>server.close(r));db.close();rmSync(dir,{recursive:true,force:true});}
});

test('聊天分页及发送频率限制',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-call-')),db=openDatabase(dir);seed(db);let time=100000;const service=chatService(db,()=>{},{now:()=>time}),user={id:1,ledger_id:1},peer={id:2,ledger_id:1};
 const route=(user,method,pathname,input={})=>service.route({method},{},new URL(pathname,'http://localhost'),user,input,()=>{});
 try{
  for(let i=0;i<30;i++)await route(user,'POST','/api/chat/messages',{kind:'text',text:'消息'+i});await assert.rejects(route(user,'POST','/api/chat/messages',{kind:'text',text:'太频繁'}),e=>e.status===429);
  time+=60001;for(let i=0;i<25;i++)await route(user,'POST','/api/chat/messages',{kind:'text',text:'下一批'+i});const page=await route(user,'GET','/api/chat/messages');assert.equal(page.messages.length,50);assert.equal(page.more,true);assert.equal((await route(user,'GET','/api/chat/messages?before='+page.messages[0].id)).messages.length,5);
 }finally{service.close();db.close();rmSync(dir,{recursive:true,force:true});}
});

test('回忆回复双方各五条、并发限额、账本隔离、导出与删除级联',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-replies-')),app=createApplication({dataDir:dir,mailer:{ready:false}}),{db,server}=app;seed(db);await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 async function call(url,method='GET',input,cookie=''){const response=await fetch(origin+url,{method,headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:input===undefined?undefined:JSON.stringify(input)});return {status:response.status,cookie:response.headers.get('set-cookie')?.split(';')[0],data:response.headers.get('content-type')?.includes('json')?await response.json():await response.text()};}
 try{
  const a=(await call('/api/login','POST',{name:'alice',password:'password-123'})).cookie,b=(await call('/api/login','POST',{name:'bob',password:'password-123'})).cookie,c=(await call('/api/login','POST',{name:'other',password:'password-123'})).cookie;
  const memory=(await call('/api/memories','POST',{day:'2026-10-07',title:'A',body:'原文',photos:[],keepPhotos:[]},a)).data.id,url='/api/memories/'+memory+'/replies';
  assert.equal((await call(url)).status,401);assert.equal((await call(url,'GET',undefined,c)).status,404);assert.equal((await call(url,'POST',{body:'越权'},c)).status,404);assert.equal((await call(url,'POST',{body:' '},a)).status,400);
  const sent=await Promise.all(Array.from({length:6},(_,i)=>call(url,'POST',{body:'回应'+i},a)));assert.equal(sent.filter(r=>r.status===200).length,5);assert.equal(sent.filter(r=>r.status===400).length,1);
  for(let i=0;i<5;i++)assert.equal((await call(url,'POST',{body:'对方'+i},b)).status,200);
  assert.equal((await call(url,'POST',{body:'第六条'},b)).status,400);const rows=(await call(url,'GET',undefined,a)).data;assert.equal(rows.length,10);assert.deepEqual(rows.map(r=>r.id),[...rows.map(r=>r.id)].sort((a,b)=>a-b));assert.equal((await call('/api/timeline','GET',undefined,a)).data[0].replies.length,10);assert.equal(db.prepare('SELECT body FROM perspectives WHERE memory_id=?').get(memory).body,'原文');
  const {memoirDocument}=await import('./memoir-export.mjs');const exported=[...memoirDocument(db,1)].join('');assert.ok(!exported.includes('后来的回应'));assert.ok(exported.includes('对方4'));
  db.prepare('UPDATE ledgers SET delete_at=? WHERE id=1').run(Date.now()+86400000);assert.equal((await call(url,'POST',{body:'只读'},a)).status,423);db.prepare('UPDATE ledgers SET delete_at=NULL WHERE id=1').run();assert.equal((await call('/api/memories/'+memory,'DELETE',undefined,a)).status,200);assert.equal(db.prepare('SELECT count(*) AS n FROM memory_replies').get().n,0);assert.equal((await call(url,'GET',undefined,b)).status,404);
 }finally{await new Promise(r=>server.close(r));db.close();rmSync(dir,{recursive:true,force:true});}
});

test('回忆录同一天共享日期节点，分页前插和裁剪后保留独立回忆卡片',()=>{
 const source=readFileSync(new URL('./public/timeline.js',import.meta.url),'utf8');
 const group=runInNewContext(source.slice(source.indexOf(' function groupDates('),source.indexOf(' function cardFor('))+';groupDates',{el:()=>({})});
 const card=day=>({dataset:{day},querySelector(){return this.date;},prepend(date){this.date=date;date.remove=()=>delete this.date;}});
 const a=card('2026-10-07'),b=card('2026-10-07'),c=card('2026-10-08');
 group([b,c]);assert.equal(b.date.dateTime,'2026-10-07');
 group([a,b,c]);assert.equal(a.date.dateTime,'2026-10-07');assert.equal(b.date,undefined);assert.equal(c.date.dateTime,'2026-10-08');
 group([b,c]);assert.equal(b.date.dateTime,'2026-10-07');
});

test('回忆卡片展示继续回应入口、已有回复及点击行为',()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');class Node{constructor(tag,text,cls){this.tag=tag;this.text=text;this.cls=cls;this.children=[];}append(...items){this.children.push(...items);}}let opened=null;const memory={id:12,perspectives:[],replies:[{body:'回应'}]};const render=runInNewContext(source.slice(source.indexOf('function conversation(r,'),source.indexOf('function previews()'))+';conversation',{el:(...args)=>new Node(...args),currentUser:{id:1},replyBubble:r=>new Node('p',r.body),openMemoryReplies:r=>{opened=r;}});const card=render(memory),button=card.children.find(n=>n.cls==='memory-reply-open');assert.ok(button);assert.equal(button.type,'button');assert.equal(button.text,'继续回应 · 1');button.onclick();assert.equal(opened,memory);assert.ok(card.children.find(n=>n.cls==='memory-replies'));
});

test('录音错误区分权限拒绝、设备占用及启动中断',async()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('async function microphone(){'),source.indexOf("$('#chat-record').onclick"));
 for(const [name,text] of [['NotAllowedError','全局麦克风'],['NotReadableError','启动失败'],['NotFoundError','未找到'],['AbortError','中断']]){const microphone=runInNewContext(code+';microphone',{setTimeout:callback=>callback(),navigator:{mediaDevices:{getUserMedia:async()=>{throw {name};}}},Error});await assert.rejects(microphone(),error=>error.message.includes(text));}
 let attempts=0;const recovered={getTracks:()=>[]};const retry=runInNewContext(code+';microphone',{setTimeout:callback=>callback(),navigator:{mediaDevices:{getUserMedia:async options=>{attempts++;if(attempts===1)throw {name:'NotReadableError'};assert.equal(options.audio.echoCancellation,false);return recovered;}}},Error});assert.equal(await retry(),recovered);assert.equal(attempts,2);
 const stream={};const microphone=runInNewContext(code+';microphone',{setTimeout:callback=>callback(),navigator:{mediaDevices:{getUserMedia:async()=>stream}},Error});assert.equal(await microphone(),stream);
});

test('App更新接口匿名读取、下载校验、发布单调构建号及路径隔离',async()=>{
 const {writeFileSync,mkdirSync}=await import('node:fs'),{spawnSync}=await import('node:child_process');const dir=mkdtempSync(path.join(os.tmpdir(),'love-app-update-')),folder=path.join(dir,'app-updates'),apk=path.join(dir,'fixture.apk');writeFileSync(apk,Buffer.from([0x50,0x4b,3,4,1,2,3]));const app=createApplication({dataDir:dir,mailer:{ready:false}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 try{
  assert.deepEqual(await (await fetch(origin+'/api/app/update')).json(),{available:false});
  const publish=code=>spawnSync(process.execPath,['scripts/publish-app.mjs',apk,folder,String(code),'1.8.0','升级测试'],{encoding:'utf8'});assert.equal(publish(10801).status,0);assert.notEqual(publish(10801).status,0);assert.notEqual(publish(10800).status,0);
  const imported=path.join(dir,'imported'),importRelease=()=>spawnSync(process.execPath,['scripts/import-app-release.mjs',folder,imported],{encoding:'utf8'});assert.equal(importRelease().status,0);assert.equal(importRelease().status,0);
  const result=await fetch(origin+'/api/app/update'),info=await result.json();assert.equal(result.status,200);assert.equal(info.versionCode,10801);assert.equal(info.packageId,'xyz.ourdays.mobile');assert.match(info.sha256,/^[a-f0-9]{64}$/);
  const download=await fetch(origin+info.downloadUrl),data=Buffer.from(await download.arrayBuffer());assert.equal(download.headers.get('content-type'),'application/vnd.android.package-archive');assert.equal(createHash('sha256').update(data).digest('hex'),info.sha256);assert.equal(data.length,info.size);assert.equal((await fetch(origin+'/api/app/download/missing.apk')).status,404);assert.equal((await fetch(origin+'/api/app/update',{method:'POST'})).status,405);
  writeFileSync(path.join(folder,'latest.json'),JSON.stringify({...info,sha256:'a'.repeat(64)}));assert.notEqual(importRelease().status,0);writeFileSync(path.join(folder,'latest.json'),JSON.stringify({...info,filename:'../fixture.apk'}));assert.notEqual(importRelease().status,0);assert.equal((await fetch(origin+'/api/app/update')).status,503);
 }finally{await new Promise(r=>app.server.close(r));app.db.close();rmSync(dir,{recursive:true,force:true});}
});

test('日历左右滑动切月，竖向滚动、点击、多指及取消不切换，滑动后阻止误点',()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),handlers={},moves=[],grid={clientWidth:360,addEventListener:(type,handler)=>{handlers[type]=handler;}},context={Set,Math,Date,view:'calendar',month:'2026-10',document:{querySelector:()=>null},move:delta=>moves.push(delta)};
 const bind=runInNewContext(source.slice(source.indexOf('function calendarSwipe(grid){'),source.indexOf("calendarSwipe($('.calendar'))"))+';calendarSwipe',context);bind(grid);const event=(x,y,id=1)=>({pointerType:'touch',button:0,pointerId:id,clientX:x,clientY:y});
 handlers.pointerdown(event(250,100));handlers.pointerup(event(120,105));assert.deepEqual(moves,[1]);let prevented=false;handlers.click({preventDefault(){prevented=true;},stopImmediatePropagation(){}});assert.equal(prevented,true);
 handlers.pointerdown(event(100,100));handlers.pointerup(event(240,110));assert.deepEqual(moves,[1,-1]);
 handlers.pointerdown(event(100,100));handlers.pointermove(event(105,180));handlers.pointerup(event(220,200));
 handlers.pointerdown(event(100,100));handlers.pointerup(event(105,100));
 handlers.pointerdown(event(250,100));handlers.pointercancel(event(250,100));handlers.pointerup(event(100,100));
 handlers.pointerdown(event(250,100));handlers.pointerdown(event(200,100,2));handlers.pointerup(event(100,100));handlers.pointerup(event(100,100,2));assert.deepEqual(moves,[1,-1]);
 handlers.pointerdown(event(250,100));context.month='2026-11';handlers.pointerup(event(100,100));assert.deepEqual(moves,[1,-1]);
 const moveContext={month:'2000-01',selected:'2000-01-01',Date,String,load:motion=>moves.push(motion)},move=runInNewContext(source.slice(source.indexOf('function move(delta,offset=0){'),source.indexOf("$('#prev').onclick"))+';move',moveContext);move(-1);assert.equal(moveContext.month,'2000-01');moveContext.month='9999-12';move(1);assert.equal(moveContext.month,'9999-12');moveContext.month='2026-12';move(1);assert.equal(moveContext.month,'2027-01');assert.equal(moves.at(-1).direction,1);assert.equal(moves.at(-1).offset,0);
});


test('通知首次仅建立游标，新消息与回忆分渠道，提醒按北京时间与收件人隔离',async()=>{
 const {notificationFeed}=await import('./notifications.mjs');const dir=mkdtempSync(path.join(os.tmpdir(),'love-notification-')),db=openDatabase(dir);
 try{
  db.exec("INSERT INTO ledgers(id,code) VALUES(1,'NOTIFY01'),(2,'NOTIFY02'); INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(1,'我','x','x',1,1),(2,'对方','x','x',1,2),(3,'别的账本','x','x',2,1);");
  const user={id:1,ledger_id:1},feed=(after,owner='1',date='2026-10-08T01:00:00Z')=>notificationFeed(db,user,new URLSearchParams(after==null?{}:{owner,after:String(after)}),new Date(date));
  db.exec("INSERT INTO chat_messages(ledger_id,sender,kind,text,created) VALUES(1,2,'text','旧消息',1)");let data=feed();assert.equal(data.events.length,0);const baseline=data.cursor;
  db.exec("INSERT INTO chat_messages(ledger_id,sender,kind,text,created) VALUES(1,2,'text','新消息',2),(1,1,'text','自己发送',3),(2,3,'text','秘密',4); INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES('2026-10-08','一起散步','',2,4,1);");data=feed(baseline);assert.deepEqual(data.events.map(e=>e.channel),['social','service']);assert.equal(data.events[0].body,'新消息');assert.equal(data.events[1].target,'2026-10-08');assert.equal(feed(data.cursor).events.length,0);assert.equal(feed(baseline,'2').events.length,0);
  db.exec("UPDATE chat_messages SET retracted_at=9 WHERE text='新消息'; DELETE FROM memories;");assert.equal(feed(baseline).events.length,0);
  db.exec("INSERT INTO reminders(ledger_id,creator,title,base_day,kind,month,day,recipient_id,private_owner) VALUES(1,1,'公开','2020-10-08','solar',10,8,NULL,NULL),(1,2,'私密','2020-10-08','solar',10,8,2,2),(1,2,'仅对方','2020-10-08','solar',10,8,2,NULL);");assert.deepEqual(feed(null).reminders.map(r=>r.body),['公开']);assert.equal(feed(null,'1','2026-10-08T00:59:00Z').reminders.length,0);db.exec('UPDATE ledgers SET delete_at=99999999 WHERE id=1');assert.equal(feed(null).reminders.length,0);assert.throws(()=>feed('bad'),e=>e.status===400);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});


test('旧通知接口需要登录且客户端版本更新入口保留',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-notification-http-')),app=createApplication({dataDir:dir,mailer:{ready:false}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
 try{assert.equal((await fetch(origin+'/api/notifications')).status,401);const script=await fetch(origin+'/notifications.js');assert.equal(script.status,200);const content=await script.text();assert.ok(content.includes('android-update-entry'));assert.ok(!content.includes('notifications-entry'));}finally{await new Promise(r=>app.server.close(r));app.db.close();rmSync(dir,{recursive:true,force:true});}
});


test('Windows私库安装包分片、服务器合并和独立更新接口',async()=>{
 const fs=await import('node:fs'),{spawnSync}=await import('node:child_process'),dir=mkdtempSync(path.join(os.tmpdir(),'love-windows-publish-')),source=path.join(dir,'source'),target=path.join(dir,'target'),installer=path.join(dir,'setup.exe');let app;
 try{
  fs.mkdirSync(source);const apk=Buffer.from([0x50,0x4b,3,4,1]);fs.writeFileSync(path.join(dir,'app.apk'),apk);
  let result=spawnSync(process.execPath,['scripts/publish-app.mjs',path.join(dir,'app.apk'),source,'10802','1.8.0','说明'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
  const bytes=Buffer.alloc(90*1024*1024+100);bytes.write('MZ');fs.writeFileSync(installer,bytes);result=spawnSync(process.execPath,['scripts/publish-app.mjs',installer,source,'10803','1.8.0','桌面更新','windows','private'],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);const info=JSON.parse(fs.readFileSync(path.join(source,'windows.json'),'utf8'));assert.equal(info.parts.length,2);assert.equal(fs.existsSync(path.join(source,info.filename)),false);
  result=spawnSync(process.execPath,['scripts/import-app-release.mjs',source,target],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.equal(createHash('sha256').update(fs.readFileSync(path.join(target,info.filename))).digest('hex'),info.sha256);assert.ok(fs.existsSync(path.join(target,'latest.json')));
  app=createApplication({dataDir:path.join(dir,'db'),appUpdateDir:target,mailer:{ready:false}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+app.server.address().port;
  // appUpdateDir is resolved from the environment in production; exercise the route directly.
  const {appUpdates}=await import('./app-updates.mjs');let output='',headers;const response={writeHead(_status,value){headers=value;},end(value){if(value)output=String(value);}};appUpdates(target)({method:'GET'},response,new URL(origin+'/api/app/update?platform=windows'));assert.equal(JSON.parse(output).packageId,'xyz.ourdays.desktop');appUpdates(target)({method:'HEAD'},response,new URL(origin+'/api/app/download/'+info.filename));assert.equal(headers['Content-Length'],bytes.length);
  fs.writeFileSync(path.join(source,info.parts[1].filename),Buffer.from('broken'));result=spawnSync(process.execPath,['scripts/import-app-release.mjs',source,target],{encoding:'utf8'});assert.notEqual(result.status,0);
 }finally{if(app){await new Promise(r=>app.server.close(r));app.db.close();}rmSync(dir,{recursive:true,force:true});}
});


test('未读只统计对方未撤回消息，已读位置单调保存且不误清并发新消息',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'love-unread-')),db=openDatabase(dir);
 try{db.exec("INSERT INTO ledgers(id,code) VALUES(1,'UNREAD01'),(2,'UNREAD02'); INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(1,'me','x','x',1,1),(2,'peer','x','x',1,2),(3,'other','x','x',2,1);");const service=chatService(db,()=>{}),call=(pathname,method='GET',input={},user={id:1,ledger_id:1})=>service.route({method},null,new URL('http://localhost/api/chat/'+pathname),user,input,()=>{}),add=(sender,ledger=1)=>db.prepare("INSERT INTO chat_messages(ledger_id,sender,kind,text,created) VALUES(?,?,'text','hi',1)").run(ledger,sender);
 for(let i=0;i<61;i++)add(2);add(1);add(3,2);let data=await call('unread');assert.equal(data.count,61);const through=data.latest;assert.equal((await call('messages')).messages.length,50);add(2);data=await call('read','POST',{through});assert.equal(data.count,1);assert.equal((await call('read','POST',{through:0})).count,1);assert.equal((await call('unread','GET',{}, {id:3,ledger_id:2})).count,0);db.exec('UPDATE chat_messages SET retracted_at=2 WHERE id=(SELECT MAX(id) FROM chat_messages WHERE ledger_id=1)');assert.equal((await call('unread')).count,0);await assert.rejects(call('read','POST',{through:99999}),e=>e.status===400);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('未读徽标显示数字、超过99折叠，清零后隐藏且聊天标题不变',()=>{
 const source=readFileSync('public/chat.js','utf8'),start=source.indexOf('function chatUnreadBadge('),code=source.slice(start).split('\n')[0],badge={},button={setAttribute(key,value){this[key]=value;}};const context={$:selector=>selector==='#chat-unread-badge'?badge:button};runInNewContext(code+';chatUnreadBadge(3);',context);assert.equal(badge.textContent,'3');assert.equal(badge.hidden,false);runInNewContext('chatUnreadBadge(120);',context);assert.equal(badge.textContent,'99+');runInNewContext('chatUnreadBadge(0);',context);assert.equal(badge.hidden,true);assert.equal(button['aria-label'],'聊天');
});


test('录音结束回调尚未执行时清理仍断开回调并释放麦克风',()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8');
 const code=source.slice(source.indexOf('function releaseRecording(){'),source.indexOf('function stopChat(){'));
 let stopped=0,paused=0;const nodes=new Map();const recorder={state:'inactive',onstop:()=>{throw Error('旧回调不应执行');},ondataavailable:()=>{},onerror:()=>{},stop:()=>{throw Error('已结束不应重复stop');}};
 const context={recordGeneration:3,voiceTimer:1,voiceRecorder:recorder,voiceStream:{getTracks:()=>[{stop:()=>stopped++}]},voiceBlob:{},voiceUrl:null,clearInterval:()=>{},URL:{revokeObjectURL:()=>{}},$:id=>{if(!nodes.has(id))nodes.set(id,{pause:()=>paused++,removeAttribute:()=>{}});return nodes.get(id);}};
 runInNewContext(code+';releaseRecording()',context);
 assert.equal(recorder.onstop,null);assert.equal(recorder.ondataavailable,null);assert.equal(recorder.onerror,null);assert.equal(stopped,1);assert.equal(paused,1);assert.equal(context.recordGeneration,4);assert.equal(context.voiceRecorder,null);
});


test('原生录音在聊天内显示计时，结束与取消恢复按钮',()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8');
 for(const agent of ['OurDaysAndroid/10805','OurDaysHarmony/10801']){
 const handlers={},nodes=new Map();let tick,cleared=0,status='';
 const context={matchMedia:()=>({matches:false}),navigator:{userAgent:agent},$:id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,pause:()=>{}});return nodes.get(id);},window:{location:{},addEventListener:(name,fn)=>handlers[name]=fn},document:{querySelectorAll:()=>[]},chatOwner:1,recordGeneration:0,voiceStarting:false,voiceRecorder:null,currentUser:{},chatSending:false,voiceSeconds:0,releaseRecording:()=>{context.recordGeneration++;},chatStatus:text=>status=text,setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>cleared++,Uint8Array,Blob,atob,URL:{createObjectURL:()=> 'blob:voice'}};
 runInNewContext(source.slice(source.indexOf('const nativeVoiceBuild=')),context);
 context.$('#chat-dialog').hidden=false;context.$('#chat-native-record').onclick({preventDefault:()=>{}});assert.equal(context.window.location.href,'/app/record-voice');
 handlers['native-voice-result']({detail:{recording:true}});context.$('#chat-native-record').onclick({preventDefault:()=>{}});assert.equal(context.window.location.href,'/app/finish-voice');assert.equal(context.$('#chat-native-cancel').hidden,false);tick();assert.match(context.$('#chat-native-record').textContent,/1秒/);
 handlers['native-voice-result']({detail:{data:'AQID',duration:2}});assert.equal(context.$('#chat-native-record').href,undefined);assert.equal(context.$('#chat-native-cancel').hidden,true);assert.equal(context.$('#chat-record-send').hidden,false);assert.ok(cleared>0);assert.equal(status,'');
 handlers['native-voice-result']({detail:{recording:true}});handlers['native-voice-result']({detail:{cancelled:true}});assert.equal(context.$('#chat-native-cancel').hidden,true);assert.equal(status,'');
 runInNewContext('voiceHeld=true',context);handlers['native-voice-result']({detail:{recording:true}});assert.equal(context.$('#chat-native-cancel').hidden,true);handlers['native-voice-result']({detail:{cancelled:true}});
 }
});


test('发送期间显示临时消息，成功移除加载状态，预览不重复上传',async()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('async function sendChat(input){'),source.indexOf("$('#chat-form').onsubmit"));let resolve,sent;const pending=new Promise(r=>resolve=r),renders=[],statuses=[];
 const context={chatSending:false,chatOwner:1,chatPending:null,chatRows:[],chatRenderKey:'',Date,renderChat:()=>renders.push(context.chatPending),chatStatus:text=>statuses.push(text),api:async(url,method,input)=>{sent=input;await pending;return {id:123};},syncChat:async()=>{}};
 const send=runInNewContext(code+';sendChat',context),task=send({kind:'image',data:'bytes',preview:'data:image/png;base64,bytes'});assert.equal(context.chatPending.pending,true);assert.equal(context.chatPending.data,undefined);assert.equal(sent.preview,undefined);assert.equal(sent.data,'bytes');resolve();assert.equal(await task,true);assert.equal(context.chatPending,null);assert.equal(context.chatRows[0].id,123);assert.equal(context.chatRows[0].data,undefined);assert.equal(context.chatRows[0].preview,undefined);assert.deepEqual(statuses,['']);
});

test('按住录音松开发送、滑动取消或转文字填入草稿，短按不录音',async()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('let voiceHold=null'));const events={},nodes=new Map();let timer,target=null,sent=0,release=0;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',style:{},children:[],classList:{toggle:()=>{}},addEventListener:(name,fn)=>events[name]=fn,setPointerCapture:()=>{},elements:{text:{value:'',focus:()=>{}}}});return nodes.get(id);};
 const context={nativeVoiceBuild:10806,nativeVoiceActive:true,voiceRecorder:null,voiceStarting:false,chatSending:false,currentUser:{},chatOwner:1,recordGeneration:0,voiceBlob:{},voiceSeconds:2,window:{location:{}},document:{querySelectorAll:()=>[],elementFromPoint:()=>({closest:()=>target})},$:node,matchMedia:()=>({matches:true}),setTimeout:fn=>{timer=fn;return 1;},clearTimeout:()=>{},releaseRecording:()=>release++,chatStatus:()=>{},transcribeVoiceDraft:async()=> '识别文字',chatBase64:async()=> 'audio-data',sendChat:async()=>{sent++;return true;}};
 const controls=runInNewContext(code+';({completeHeldVoice})',context);node('#chat-dialog').hidden=false;const event=id=>({pointerId:id,button:0,preventDefault:()=>{},type:'pointerup'});
 events.pointerdown(event(1));events.pointerup(event(1));assert.equal(context.window.location.href,undefined);
 events.pointerdown(event(2));await timer();let dragPrevented=false;events.dragstart({preventDefault:()=>dragPrevented=true});assert.equal(dragPrevented,true);assert.equal(context.window.location.href,'/app/record-voice');events.pointermove(event(2));assert.equal(context.window.location.href,'/app/record-voice');assert.equal(node('#chat-native-record').draggable,false);events.pointerup(event(2));assert.equal(context.window.location.href,'/app/finish-voice');await controls.completeHeldVoice();assert.equal(sent,1);
 events.pointerdown(event(3));await timer();target={dataset:{action:'cancel'}};events.pointermove(event(3));events.pointerup(event(3));assert.equal(context.window.location.href,'/app/cancel-voice');await controls.completeHeldVoice();assert.equal(sent,1);
 events.pointerdown(event(4));await timer();target={dataset:{action:'text'}};events.pointermove(event(4));events.pointerup(event(4));await controls.completeHeldVoice();assert.equal(node('#chat-form').elements.text.value,'识别文字');assert.equal(sent,1);assert.ok(release>0);
});


test('四个主视图互斥切换，聊天备忘不是弹窗，取消选图恢复原页面',async()=>{
 const html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8'),source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');assert.match(html,/<section id="chat-dialog"/);assert.match(html,/<section id="memos-dialog"/);assert.ok(!html.includes('<dialog id="chat-dialog"'));assert.ok(!html.includes('<dialog id="memos-dialog"'));
 const nodes=new Map(),calls=[];const context={view:'calendar',loadVersion:0,timelineVersion:0,currentUser:{id:1},$:selector=>{if(!nodes.has(selector))nodes.set(selector,{hidden:false,setAttribute(name,value){this[name]=value;}});return nodes.get(selector);},leaveChatView:()=>calls.push('leave-chat'),stopMemos:()=>calls.push('leave-memos'),openChatView:()=>calls.push('chat'),openMemoView:()=>calls.push('memos'),load:()=>calls.push('load'),window:{addEventListener:()=>{}}};
 const actions=runInNewContext(source.slice(source.indexOf('function paintMainViews(){'),source.indexOf('async function loadTimeline(){'))+';({switchView,handlePickerState})',context);
 actions.switchView('chat');assert.equal(nodes.get('#chat-dialog').hidden,false);assert.equal(nodes.get('.workspace').hidden,true);assert.equal(nodes.get('#chat-open')['aria-pressed'],'true');
 actions.handlePickerState({detail:{active:true}});actions.switchView('calendar');actions.handlePickerState({detail:{active:false}});assert.equal(context.view,'chat');assert.equal(nodes.get('#chat-dialog').hidden,false);
 actions.switchView('memos');assert.equal(nodes.get('#chat-dialog').hidden,true);assert.equal(nodes.get('#memos-dialog').hidden,false);actions.switchView('timeline');assert.equal(nodes.get('#memoir').hidden,false);assert.equal(nodes.get('#memos-dialog').hidden,true);assert.ok(calls.includes('leave-memos'));
 actions.handlePickerState({detail:{active:true}});context.currentUser={id:2};actions.switchView('calendar');actions.handlePickerState({detail:{active:false}});assert.equal(context.view,'calendar');
});




test('长按主页面消息使用页面容器，按住录音不显示旧取消按钮，松手落点决定取消',async()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8');
 const handlers={},opened=[],host={id:'chat-dialog'};let timer;
 const attach=runInNewContext(source.slice(source.indexOf('function chatMessageMenu('),source.indexOf('function chatHeader'))+';chatMessageMenu',{$:()=>host,chatPressTimer:null,chatPressStart:null,chatLongPressed:false,setTimeout:fn=>{timer=fn;return 1;},clearTimeout:()=>{},Math,openChatMenu:(...args)=>opened.push(args)});
 const card={closest:()=>null,addEventListener:(name,fn)=>handlers[name]=fn};attach(card,{id:10});handlers.pointerdown({pointerType:'touch',clientX:20,clientY:30,target:{closest:()=>null}});timer();assert.equal(opened[0][3],host);
 const code=source.slice(source.indexOf('let voiceHold=null')),events={},nodes=new Map();let startTimer,target=null;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,style:{},children:[],classList:{toggle:()=>{}},addEventListener:(name,fn)=>events[name]=fn,setPointerCapture:()=>{}});return nodes.get(id);};
 const context={nativeVoiceBuild:10808,nativeVoiceActive:true,voiceRecorder:null,voiceStarting:false,chatSending:false,currentUser:{},chatOwner:1,recordGeneration:0,window:{location:{}},document:{querySelectorAll:()=>[],elementFromPoint:()=>({closest:()=>target})},$:node,matchMedia:()=>({matches:true}),setTimeout:fn=>{startTimer=fn;return 1;},clearTimeout:()=>{},releaseRecording:()=>{},chatStatus:()=>{}};
 runInNewContext(code,context);events.pointerdown({button:0,pointerId:1,preventDefault:()=>{}});await startTimer();target={dataset:{action:'cancel'}};
 events.pointerup({type:'pointerup',pointerId:1,clientX:20,clientY:100});assert.equal(context.window.location.href,'/app/cancel-voice');
});




test('聊天切回复用消息并定位最新，备忘缓存切页保留但注销清空且旧请求不回写',async()=>{
 const chatSource=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),chatCode=chatSource.slice(chatSource.indexOf('function openChatView(){'),chatSource.indexOf("$('#chat-open').onclick"));const list={scrollTop:50,scrollHeight:1200},rows=[{id:1,text:'已经加载'}],chat={chatRows:rows,chatOldest:1,chatViewportPinned:false,$:()=>list,chatSyncSince:20,chatGeneration:1,chatBusy:true,chatTimer:1,chatSelecting:false,chatSelected:new Set(),clearTimeout:()=>{},closeChatMenu:()=>{},chatSelection:()=>{},chatHeader:()=>{},chatStatus:()=>{},renderChat:()=>assert.equal(chat.chatRows,rows),syncChat:async()=>{}};await runInNewContext(chatCode+';openChatView',chat)();assert.equal(chat.chatRows,rows);assert.equal(chat.chatOldest,1);assert.equal(list.scrollTop,1200);assert.equal(chat.chatViewportPinned,true);
 const source=readFileSync(new URL('./public/memos.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('async function openMemoView(){'),source.indexOf("$('#memo-add').onclick")),nodes=new Map();let resolve,clears=0,renders=0;const cached={notes:[{body:'私密缓存'}]},pending=new Promise(r=>resolve=r);
 const context={currentUser:{id:1},memoUser:1,memoData:cached,memoLoad:0,memoEditMode:false,JSON,Promise,Boolean,$:id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,close:()=>{},replaceChildren:()=>clears++});return nodes.get(id);},resetMemoEditor:()=>{},memoStatus:()=>{},renderMemos:()=>renders++,api:async url=>{await pending;return url==='/api/me'?{id:1}:cached;}};
 const actions=runInNewContext(code+';({openMemoView,stopMemos})',context),task=actions.openMemoView();assert.equal(clears,0);assert.equal(context.memoData,cached);actions.stopMemos(false);assert.equal(context.memoData,cached);assert.equal(clears,0);context.memoEditMode=true;actions.stopMemos(false);assert.equal(context.memoEditMode,false);assert.equal(context.memoData,cached);assert.equal(renders,1);actions.stopMemos();context.currentUser={id:2};resolve();await task;assert.equal(context.memoData,null);assert.equal(context.memoUser,null);assert.equal(renders,1);assert.ok(clears>0);
});


test('取消滑动切页签，保留日历切月，撤回提示只显示在聊天记录',()=>{
 const app=readFileSync(new URL('./public/app.js',import.meta.url),'utf8'),chat=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8');
 assert.ok(!app.includes('mainViewSwipe'));assert.ok(app.includes("calendarSwipe($('.calendar'))"));
 assert.ok(chat.includes("mine?'你撤回了一条消息':'对方撤回了一条消息'"));
 assert.ok(!/chatStatus\(['"]已撤回/.test(chat));
});


test('回忆提示在对方记录视角或回应后隐藏，回忆录始终隐藏',()=>{
 const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8');
 class Node{constructor(tag,text,cls){this.cls=cls;this.children=[];}append(...items){this.children.push(...items);}}
 const render=runInNewContext(source.slice(source.indexOf('function conversation(r,'),source.indexOf('function previews()'))+';conversation',{el:(...args)=>new Node(...args),currentUser:{id:1},replyBubble:()=>new Node('p'),openMemoryReplies:()=>{}});
 const hasInvite=(memory,options)=>render(memory,options).children.some(n=>n.cls==='conversation-invite');
 const own={author:1,body:'记录',photos:[]},peer={author:2,body:'另一种视角',photos:[]};
 assert.equal(hasInvite({perspectives:[own]}),true);
 assert.equal(hasInvite({perspectives:[own],replies:[{author:1}]}),true);
 assert.equal(hasInvite({perspectives:[own,peer]}),false);
 assert.equal(hasInvite({perspectives:[own],replies:[{author:2}]}),false);
 assert.equal(hasInvite({perspectives:[own]},{showInvite:false}),false);
 assert.ok(readFileSync(new URL('./public/timeline.js',import.meta.url),'utf8').includes('conversation(row,{showInvite:false})'));
});


test('系统设置中的导航偏好只在移动App生效，保存并恢复且存储禁用时可切换',()=>{
 const source=readFileSync(new URL('./public/settings.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('const mobilePersonalization='));
 function boot(agent,saved,storageFails=false){
  const radios=[{value:'top'},{value:'bottom'}],nodes=new Map(),writes=[];let bottom=false,opened=0,closed=0;
  const get=id=>{if(!nodes.has(id))nodes.set(id,{classList:{toggle:(name,value)=>bottom=value},showModal:()=>opened++});return nodes.get(id);};
  runInNewContext(code,{navigator:{userAgent:agent},$:get,switchView:name=>{assert.equal(name,'system');opened++;},document:{querySelectorAll:()=>radios},localStorage:{getItem:()=>{if(storageFails)throw Error();return saved;},setItem:(key,value)=>{if(storageFails)throw Error();writes.push(value);}},menuOpen:()=>closed++});
  return {radios,nodes,writes,get,bottom:()=>bottom,opened:()=>opened,closed:()=>closed};
 }
 for(const agent of ['OurDaysAndroid/10808','OurDaysHarmony/10801']){
  const mobile=boot(agent,'bottom');assert.equal(mobile.bottom(),true);assert.equal(mobile.get('#system-personalization').hidden,false);mobile.get('#system-open').onclick();assert.equal(mobile.opened(),1);assert.equal(mobile.closed(),1);
  mobile.radios[0].checked=true;mobile.radios[0].onchange();assert.equal(mobile.bottom(),false);assert.deepEqual(mobile.writes,['top']);
 }
 for(const agent of ['browser','OurDaysWindows/1.8.0']){const client=boot(agent,'bottom');assert.equal(client.bottom(),false);assert.equal(client.get('#system-personalization').hidden,true);client.radios[1].checked=true;client.radios[1].onchange();assert.equal(client.bottom(),false);assert.equal(client.writes.length,0);}
 const denied=boot('OurDaysAndroid/10808',null,true);denied.radios[1].checked=true;denied.radios[1].onchange();assert.equal(denied.bottom(),true);
 const html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8');assert.equal((html.match(/id="android-update-entry"/g)||[]).length,1);assert.ok(html.indexOf('id="android-update-entry"')>html.indexOf('id="system-dialog"'));
});


test('App复制使用同步兼容路径，网页权限失败后回退且清理临时字段',async()=>{
 const source=readFileSync(new URL('./public/chat.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('async function copyChatText('));
 for(const agent of ['OurDaysAndroid/10808','OurDaysHarmony/10801','browser']){
  let removed=0,restored=0,copied=0,attempts=0;const field={style:{},setAttribute:()=>{},focus:()=>{},select:()=>{},setSelectionRange:()=>{},remove:()=>removed++};
  const copy=runInNewContext(code+';copyChatText',{navigator:{userAgent:agent,clipboard:{writeText:async()=>{attempts++;throw Error('denied');}}},document:{createElement:()=>field,activeElement:{focus:()=>restored++},body:{append:()=>{}},execCommand:command=>{assert.equal(command,'copy');copied++;return true;}}});
  await copy('测试文字');assert.equal(field.value,'测试文字');assert.equal(copied,1);assert.equal(removed,1);assert.equal(restored,1);assert.equal(attempts,agent==='browser'?1:0);
 }
});

test('设置弹窗与嵌套弹窗锁定背景，全部关闭后恢复原滚动位置',()=>{
 const source=readFileSync(new URL('./public/dialog-history.js',import.meta.url),'utf8'),code=source.slice(source.indexOf('// Freeze the document'));
 let observe,open=false,moves=[],touch;const style={position:'',top:'',left:'',width:'',overflow:''};
 runInNewContext(code,{MutationObserver:class{constructor(fn){observe=fn;}observe(){}},document:{body:{style},querySelector:()=>open?{}:null,querySelectorAll:()=>[{}],addEventListener:(name,fn)=>touch=fn},window:{scrollY:900,scrollX:0,scrollTo:value=>moves.push(value)}});
 open=true;observe();assert.equal(style.position,'fixed');assert.equal(style.top,'-900px');let prevented=false;touch({target:{closest:()=>null},preventDefault:()=>prevented=true});assert.equal(prevented,true);
 observe();assert.equal(moves.length,0);open=false;observe();assert.equal(style.position,'');assert.equal(moves.length,1);assert.equal(moves[0].top,900);
});


test('图片双指缩放、拖动边界、缩放上限与关闭重置',()=>{
 const source=readFileSync(new URL('./public/photo-viewer.js',import.meta.url),'utf8'),nodes=new Map();
 const get=id=>{if(!nodes.has(id))nodes.set(id,{style:{},events:{},clientWidth:300,clientHeight:200,addEventListener(name,fn){this.events[name]=fn;},setPointerCapture:()=>{},close(){this.closed=true;}});return nodes.get(id);};
 const actions=runInNewContext(source+';({zoomPhotoView,resetPhotoView,state:()=>({scale:photoScale,x:photoX,y:photoY})})',{$:get,Map,Math,Date,innerWidth:300,innerHeight:200,window:{addEventListener:()=>{}}});
 actions.resetPhotoView();const stage=get('#photo-viewer-stage'),viewer=get('#photo-viewer');
 const event=(id,x,y,type='pointermove')=>({pointerId:id,clientX:x,clientY:y,button:0,pointerType:'touch',type,preventDefault:()=>{}});
 stage.events.pointerdown(event(1,100,100));stage.events.pointerdown(event(2,200,100));stage.events.pointermove(event(2,300,100));assert.equal(actions.state().scale,2);
 stage.events.pointerup(event(2,300,100,'pointerup'));stage.events.pointermove(event(1,1000,100));assert.ok(actions.state().x<=150);
 stage.events.pointerup(event(1,1000,100,'pointerup'));stage.events.click({detail:1});assert.ok(!viewer.closed);
 stage.events.pointerdown(event(3,90,100));stage.events.pointermove(event(3,120,100));stage.events.pointerup(event(3,90,100,'pointerup'));stage.events.click({detail:1});assert.ok(!viewer.closed);
 actions.zoomPhotoView(99);assert.equal(actions.state().scale,5);actions.zoomPhotoView(-1);assert.equal(actions.state().scale,1);assert.equal(actions.state().x,0);
 actions.zoomPhotoView(2);stage.events.pointerdown(event(4,60,60));stage.events.pointerup(event(4,60,60,'pointerup'));stage.events.click({detail:1});
 assert.equal(viewer.closed,true);viewer.events.close();assert.equal(actions.state().scale,1);
});


test('图片查看器仅在打开时显示，整张图片可点击关闭且不显示工具栏',()=>{
 const css=readFileSync(new URL('./public/style.css',import.meta.url),'utf8'),html=readFileSync(new URL('./public/index.html',import.meta.url),'utf8');
 assert.ok(css.includes('#photo-viewer:not([open]){display:none}'));
 assert.ok(css.includes('#photo-viewer[open]{display:flex;'));
 assert.ok(!/#photo-viewer\s*\{[^}]*display\s*:\s*flex/.test(css));
 assert.ok(html.includes('<button id="photo-viewer-stage"'));
 assert.doesNotMatch(html,/photo-viewer-tools|photo-zoom-(in|out|reset)|photo-viewer-hint/);
});


test('客户端下载仅展示安卓和鸿蒙，未发布和错误不生成链接，不接受外站地址',async()=>{
 const source=readFileSync(new URL('./public/client-downloads.js',import.meta.url),'utf8');
 class Node{constructor(tag,text){this.tag=tag;this.textContent=text;this.children=[];this.hidden=false;}append(...items){this.children.push(...items);}replaceChildren(){this.children=[];}}
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Node('div'));return nodes.get(id);};
 const requests=[];
 const context={navigator:{userAgent:'browser'},$:get,el:(...args)=>new Node(...args),Promise,URL,location:{href:'https://love.11215739.xyz:11961/',origin:'https://love.11215739.xyz:11961'},menuOpen:()=>{},api:async url=>{requests.push(url);return url.includes('android')?{available:true,downloadUrl:'/api/app/download/a.apk',filename:'a.apk',versionName:'1.8.0',size:1024}:{available:true,downloadUrl:'https://evil.example/b.hap'};}};
 const refresh=runInNewContext(source+';refreshClientDownloads',context);await refresh();const rows=get('#client-download-list').children;
 assert.deepEqual(requests,['/api/app/update?platform=android','/api/app/update?platform=harmony']);
 assert.deepEqual(rows.map(row=>row.children[0].textContent),['Android 安卓版','HarmonyOS 鸿蒙测试版']);
 assert.equal(rows[0].children[2].hidden,false);assert.equal(rows[0].children[2].href,'/api/app/download/a.apk');assert.equal(rows[1].children[2].hidden,true);assert.equal(rows[1].children[1].textContent,'暂时无法获取，请重新打开设置');assert.ok(rows[0].children[1].textContent.includes('安装包大小：1.0 KB'));
 context.api=async()=>({available:false});await refresh();assert.equal(get('#client-download-list').children[1].children[1].textContent,'暂未发布');
 context.api=async url=>url.includes('harmony')?{available:true,downloadUrl:'/api/app/download/a.hap',filename:'a.hap',versionName:'1.8.0',size:134009}:{available:false};await refresh();const harmony=get('#client-download-list').children[1];assert.equal(harmony.children[2].hidden,false);assert.equal(harmony.children[2].href,'/api/app/download/a.hap');assert.match(harmony.children[1].textContent,/需匹配设备签名/);
});


test('Android、鸿蒙与Windows系统设置隐藏客户端下载且不请求包信息',()=>{
 const source=readFileSync(new URL('./public/client-downloads.js',import.meta.url),'utf8');
 for(const agent of ['OurDaysAndroid/10808','OurDaysHarmony/10801','OurDaysWindows/1.8.0','browser']){
  const nodes=new Map();let opened=0;const get=id=>{if(!nodes.has(id))nodes.set(id,{showModal:()=>opened++});return nodes.get(id);};
  runInNewContext(source,{navigator:{userAgent:agent},$:get,switchView:name=>{assert.equal(name,'system');opened++;},menuOpen:()=>{},api:()=>{throw Error('Native client must not request downloads');}});
  const native=agent!=='browser';assert.equal(get('#client-downloads').hidden,native);if(native){get('#system-open').onclick();assert.equal(opened,1);}
 }
});

function chatReadFixture(){
 const source=readFileSync('public/chat.js','utf8'),code=source.slice(source.indexOf('function mergeChatReadState('),source.indexOf("$('#chat-earlier').onclick=jumpToUnreadChat")),button={hidden:true},nodes=new Map(),requests=[],list={clientHeight:200,scrollTop:600,getBoundingClientRect:()=>({top:0,bottom:200}),querySelectorAll:()=>[...nodes.values()],querySelector:selector=>nodes.get(Number(selector.match(/\d+/)[0]))},dialog={hidden:false};
 const context={chatReadThrough:0,chatUnreadTotal:6,chatReadSeen:new Set(),chatUnreadDismissedThrough:0,chatReadFrame:null,chatReadSaving:false,chatReadReady:true,chatOwner:1,chatGeneration:1,chatRows:[],document:{hidden:false,querySelector:()=>null},$:selector=>selector==='#chat-messages'?list:selector==='#chat-earlier'?button:dialog,chatUnreadBadge(){},requestAnimationFrame:()=>1,api:async(url,method,data)=>{requests.push(data.through);return {readThrough:data.through,count:0};}};
 const add=(id,top,sender=2)=>{context.chatRows.push({id,sender});nodes.set(id,{dataset:{messageId:String(id)},getBoundingClientRect:()=>({top,bottom:top+100,height:100})});};
 const actions=runInNewContext(code+';({updateChatRead,jumpToUnreadChat,flushChatRead,mergeChatReadState})',context);return {context,button,list,requests,add,...actions};
}

test('输入法收缩聊天区域时只跟随原本在底部的消息，查看历史时保留位置',()=>{
 const source=readFileSync('public/chat.js','utf8'),code=source.slice(source.indexOf('let chatViewportPinned='),source.indexOf('async function syncChat('));
 const list={clientHeight:500,scrollHeight:1500,scrollTop:1000,addEventListener(){}},field={addEventListener(){}},styles=new Map();let resized;
 const context={$:selector=>selector==='#chat-messages'?list:selector==='#chat-form'?{elements:{text:field}}:{hidden:false},innerHeight:800,window:{visualViewport:{height:500,scale:1,addEventListener(){}},addEventListener(){}},document:{documentElement:{style:{setProperty:(name,value)=>styles.set(name,value)}}},queueChatRead(){},ResizeObserver:class{constructor(callback){resized=callback;}observe(){}}};
 const actions=runInNewContext(code+';({rememberChatBottom,refreshChatViewport})',context);
 actions.rememberChatBottom();list.clientHeight=250;resized();assert.equal(list.scrollTop,1500);
 list.scrollTop=200;actions.rememberChatBottom();list.clientHeight=150;resized();assert.equal(list.scrollTop,200);
 actions.refreshChatViewport();assert.equal(styles.get('--chat-viewport-height'),'500px');
 context.window.visualViewport.height=800;actions.refreshChatViewport();assert.equal(styles.get('--chat-viewport-height'),'800px');assert.equal(list.scrollTop,200);
});

test('未读提示只在未读跨度超过聊天区域时显示，点击后定位并抑制旧批次',()=>{
 const f=chatReadFixture();for(let id=1;id<=6;id++)f.add(id,(id-5)*100);f.updateChatRead();assert.equal(f.button.hidden,false);assert.equal(f.context.chatReadSeen.has(5),true);assert.equal(f.context.chatReadSeen.has(1),false);assert.deepEqual(f.requests,[]);
 f.jumpToUnreadChat();assert.equal(f.list.scrollTop,188);assert.equal(f.button.hidden,true);f.updateChatRead();assert.equal(f.button.hidden,true);
 f.add(7,300);f.updateChatRead();assert.equal(f.button.hidden,true);f.add(8,400);f.add(9,500);f.updateChatRead();assert.equal(f.button.hidden,false);
 for(const row of f.context.chatRows)f.context.chatReadSeen.add(row.id);f.updateChatRead();assert.equal(f.button.hidden,true);
});

test('初始化聊天不发送空闲录音取消导航，等待授权时退出仍取消录音',()=>{
 const source=readFileSync('public/chat.js','utf8'),leave=source.slice(source.indexOf('function leaveChatView()')).split('\n')[0],command=source.slice(source.indexOf('function nativeVoiceCommand('),source.indexOf('function finishHeldVoice('));
 for(const pending of [false,true]){
  let released=0;const nodes=new Map(),node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,close(){},querySelectorAll:()=>[]});return nodes.get(id);};
  const context={window:{location:{}},$:node,chatStatus(){},chatReadFrame:null,chatReadSaving:false,chatGeneration:0,chatBusy:false,chatTimer:null,chatOwner:null,voiceHoldTimer:null,voiceHold:null,voiceHeld:false,voiceHoldAction:'send',nativeVoiceBuild:10902,nativeVoicePending:pending,nativeVoiceActive:false,chatSelecting:false,chatSelected:new Set(),chatSelection(){},closeChatMenu(){},releaseRecording(){released++;},clearTimeout(){}};
  runInNewContext(leave+'\n'+command+'\nleaveChatView();',context);
  assert.equal(context.window.location.href,pending?'/app/cancel-voice':undefined);assert.equal(context.nativeVoicePending,false);assert.equal(released,1);
 }
});

test('只有连续读到的消息推进已读位置，不能跳过屏外未读或在后台标记已读',async()=>{
 const f=chatReadFixture();f.add(1,-100);f.add(2,0,1);f.add(3,100);f.context.chatReadSeen.add(3);await f.flushChatRead();assert.deepEqual(f.requests,[]);
 f.context.document.hidden=true;f.updateChatRead();assert.equal(f.context.chatReadSeen.has(1),false);assert.equal(f.button.hidden,true);f.context.chatReadSeen.add(1);await f.flushChatRead();assert.deepEqual(f.requests,[]);
 f.context.document.hidden=false;await f.flushChatRead();assert.deepEqual(f.requests,[3]);assert.equal(f.context.chatReadThrough,3);assert.equal(f.context.chatReadSeen.size,0);
 f.mergeChatReadState({readThrough:1,count:0});assert.equal(f.context.chatReadThrough,3);
});
