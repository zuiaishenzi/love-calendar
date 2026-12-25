import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {Script,createContext} from 'node:vm';
import path from 'node:path';
import os from 'node:os';
import {appUpdates} from './app-updates.mjs';
import {releaseDefinition,validateRelease} from './scripts/app-release-manifest.mjs';
import {openDatabase} from './db.mjs';
import {widgetService} from './widget.mjs';

// Match FormManagerDelegate::ParseAction: preserve params and overwrite outer action.
function deliveredFormMessage(event){return JSON.stringify({...event.params,params:{...event.params},action:event.action});}

function harmonyWidgetFixture(){
 const model=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/WidgetModel.ets','utf8'),{mode:'transform'}).replaceAll('export ',''),messageLayout=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/WidgetMessages.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export ',''),source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/HarmonyWidget.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export ','');
 const files=new Map(),handles=new Map(),pushed=[],requests=[];let fd=0,fetcher=async()=>({owner:1,item:{type:'note',id:1,text:'给你的一点想念',target:'notes'},peer:{name:'对方'},countdown:null,unreadCount:1,updatedAt:1});
 const imageOps=[];
 const image={createImageSource:fd=>({getImageInfo:async()=>({size:{width:2000,height:1000}}),createPixelMap:async options=>{let size={...(options?.desiredSize||{width:2000,height:1000})};return {getImageInfo:async()=>({size}),crop:async rect=>{imageOps.push({crop:rect});size={...rect.size};},scale:async(x,y)=>{size={width:Math.round(size.width*x),height:Math.round(size.height*y)};},readPixelsToBuffer:async buffer=>new Uint8Array(buffer).fill(255),release:async()=>{}};},release(){}}),createImagePacker:()=>({packing:async(pixels,options)=>{imageOps.push({packed:(await pixels.getImageInfo()).size,quality:options.quality});return new ArrayBuffer(100);},release:async()=>{}})};
 const context={filesDir:'/private'};let updater=async()=>{};
 const fs={listFileSync(dir){return [...files.keys()].filter(p=>p.startsWith(dir+'/')).map(p=>p.slice(dir.length+1));},readTextSync(p){if(!files.has(p))throw Error('missing');return files.get(p);},openSync(p){handles.set(++fd,p);return {fd};},writeSync(fd,value){files.set(handles.get(fd),value);},statSync(fd){return {size:files.get(handles.get(fd))?.byteLength||100};},readSync(fd,buffer){return buffer.byteLength;},closeSync(){},renameSync(a,b){files.set(b,files.get(a));files.delete(a);},unlinkSync(p){files.delete(p);},OpenMode:{READ_ONLY:0,READ_WRITE:2,CREATE:64,TRUNC:512}};
 const rcp={Request:class{constructor(url){this.url=url;}},createSession:()=>({fetch:async request=>{requests.push(request);const state=await fetcher(request);return {statusCode:state.status||200,toString:()=>JSON.stringify(state)};},close(){}})};
 const actions=new Script(model+'\n'+messageLayout+'\n'+source+';({fitWidgetMessages,HarmonyWidget,widgetView,validWidgetTarget});').runInNewContext({text:{WordBreak:{BREAK_WORD:2},FontCollection:{getGlobalInstance:()=>({})},ParagraphBuilder:class{pushStyle(style){this.font=style.fontSize;}addText(value){this.value=value;}build(){let width;return {layout:w=>width=w,getHeight:()=>this.value.split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(Array.from(line).length*this.font/width)),0)*this.font*1.25};}}},fs,image,util:{Base64Helper:class{encodeToStringSync(bytes){return Buffer.from(bytes).toString("base64");}}},rcp,SERVER_URL:'https://love.example/',formProvider:{updateForm:async(id,data)=>{pushed.push({id,data:JSON.parse(JSON.stringify(data))});await updater(id,data);}},formBindingData:{createFormBindingData:value=>value}});
 return {...actions,context,files,pushed,requests,imageOps,setFetch:fn=>fetcher=fn,setUpdate:fn=>updater=fn};
}
test('鸿蒙卡片点击刷新先改变本地旋转状态，再发送事件，不依赖网络回传',()=>{
 const source=readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysCard.ets','utf8'),method=source.slice(source.indexOf('  private refreshCard('),source.indexOf('  build()'));
 const events=[],Harness=new Script(stripTypeScriptTypes('class Harness {refreshAngle=0;'+method+'};Harness;',{mode:'transform'})).runInNewContext({postCardAction:(card,event)=>events.push({angle:card.refreshAngle,event})}),card=new Harness();
 card.refreshCard();card.refreshCard();assert.deepEqual(events.map(row=>row.angle),[360,720]);assert.equal(events[0].event.action,'message');assert.equal(events[0].event.params.widgetAction,'refresh');
});

test('鸿蒙已有卡片在回调时补登记，不因升级后本机登记缺失忽略已读',async()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysFormAbility.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export default ',''),registered=new Set(),calls=[];
 const Ability=new Script(source+';OurDaysFormAbility;').runInNewContext({FormExtensionAbility:class{context={};},HarmonyWidget:{forms:()=>[...registered],add:(_c,id)=>{if(/^[0-9]+$/.test(id))registered.add(id);},remove:(_c,id)=>registered.delete(id),refresh:async(...args)=>calls.push(args)},formInfo:{FormState:{READY:0}},formBindingData:{createFormBindingData:x=>x},console:{warn(){},error(){},info(){}}}),ability=new Ability();
 ability.onFormEvent('123',JSON.stringify({action:'read',type:'note',id:'8',owner:'1'}));await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,1);assert.ok(registered.has('123'));assert.equal(calls[0][1].action,'read');assert.equal(calls[0][1].id,'8');
 ability.onUpdateForm('456');assert.ok(registered.has('456'));const before=calls.length;ability.onFormEvent('bad',JSON.stringify({action:'read'}));assert.equal(calls.length,before);
});

test('鸿蒙系统将action改为message后，仍能分发已读与刷新并兼容旧卡片参数',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysFormAbility.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export default ',''),ids=new Set(),calls=[];
 const Ability=new Script(source+';OurDaysFormAbility;').runInNewContext({FormExtensionAbility:class{context={};},HarmonyWidget:{forms:()=>[...ids],add:(_c,id)=>ids.add(id),refresh:(...args)=>calls.push(args)},console:{info(){},warn(){},error(){}}}),ability=new Ability();
 for(const params of [{widgetAction:'read',type:'note',id:'5',owner:'1'},{action:'read',type:'note',id:'5',owner:'1'}])ability.onFormEvent('123',deliveredFormMessage({action:'message',params}));
 assert.equal(calls.length,2);for(const call of calls){assert.equal(call[1].action,'read');assert.equal(call[1].id,'5');assert.equal(call[1].owner,'1');}
 ability.onFormEvent('123',deliveredFormMessage({action:'message',params:{widgetAction:'refresh'}}));assert.equal(calls.length,3);assert.equal(calls[2][1],undefined);assert.equal(calls[2][2],true);
 ability.onFormEvent('123',deliveredFormMessage({action:'message',params:{widgetAction:'other'}}));assert.equal(calls.length,3);
});

test('鸿蒙卡片已读与刷新经系统包装、原生请求及真实数据库推进状态',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'harmony-read-')),db=openDatabase(dir);let clock=100;
 try{
  db.exec("INSERT INTO ledgers(id,code) VALUES(1,'HARMONYREAD');INSERT INTO users(id,name,hash,salt,ledger_id,seat) VALUES(1,'sender','h','s',1,1),(2,'reader','h','s',1,2);");
  const backend=widgetService(db,{now:()=>clock++}),user=id=>db.prepare('SELECT * FROM users WHERE id=?').get(id),id=backend.route({method:'POST'},new URL('https://love.example/api/widget/notes'),user(1),{text:'已读链路测试'},()=>{}).id;
  const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'121');let releaseRead;
  f.setFetch(async request=>{if(request.method==='POST')await new Promise(resolve=>releaseRead=resolve);return backend.route({method:request.method},new URL(request.url),user(2),request.content?JSON.parse(request.content):{},()=>{});});service.session(c,2,'session='+'a'.repeat(64));await service.refresh(c);
  const tasks=[],refresh=service.refresh.bind(service);service.refresh=(...args)=>{const task=refresh(...args);tasks.push(task);return task;};
  const form=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysFormAbility.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export default ',''),Ability=new Script(form+';OurDaysFormAbility;').runInNewContext({FormExtensionAbility:class{context=c;},HarmonyWidget:service,console:{info(){},error(){}}}),ability=new Ability();
  const cardSource=readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysCard.ets','utf8'),method=cardSource.slice(cardSource.indexOf('  private refreshCard('),cardSource.indexOf('  build()')),Card=new Script(stripTypeScriptTypes('class Card {refreshAngle=0;hasItem=true;reading=false;fitReady=true;fittedCount=1;fitOwner=2;completedSource="measured";sourceKey(){return "measured";}fittedItems=JSON.stringify([{type:"note",id:'+id+'}]);owner=2;itemType="note";itemId='+id+';'+method+'};Card;',{mode:'transform'})).runInNewContext({postCardAction:(_card,event)=>ability.onFormEvent('121',deliveredFormMessage(event)),console:{info(){}}}),card=new Card();
  card.readCard();for(let i=0;!releaseRead&&i<20;i++)await new Promise(resolve=>setImmediate(resolve));assert.ok(releaseRead);assert.equal(service.currentView(c).reading,true);assert.equal(service.currentView(c).hasItem,true);assert.equal(db.prepare('SELECT read_at FROM widget_notes WHERE id=?').get(id).read_at,null);
  card.reading=true;card.readCard();assert.equal(tasks.length,1);assert.deepEqual(JSON.parse(f.requests.at(-1).content),{items:[{type:'note',id}]});releaseRead();await tasks[0];assert.ok(db.prepare('SELECT read_at FROM widget_notes WHERE id=?').get(id).read_at);assert.equal(service.currentView(c).reading,false);assert.equal(service.currentView(c).hasItem,false);assert.equal(f.pushed.at(-1).data.hasItem,false);
  const next=backend.route({method:'POST'},new URL('https://love.example/api/widget/notes'),user(1),{text:'刷新之后的新留言'},()=>{}).id;card.refreshCard();assert.equal(card.refreshAngle,360);assert.equal(tasks.length,2);await tasks[1];assert.equal(f.requests.at(-1).method,'GET');assert.equal(service.currentView(c).itemId,next);assert.equal(f.pushed.at(-1).data.body,'刷新之后的新留言');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('鸿蒙已读请求失败保留消息、显示重试并结束忙碌状态',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'122');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 f.setFetch(async()=>({status:403}));await service.refresh(c,{action:'read',type:'note',id:'1',owner:'1'});assert.equal(service.currentView(c).hasItem,true);assert.equal(service.currentView(c).reading,false);assert.equal(service.currentView(c).readFailed,true);assert.match(service.currentView(c).caption,/重试/);
 f.setFetch(async()=>({owner:1,item:null,peer:null,countdown:null,unreadCount:0,updatedAt:20}));await service.refresh(c,{action:'read',type:'note',id:'1',owner:'1'});assert.equal(service.currentView(c).hasItem,false);assert.equal(service.currentView(c).readFailed,false);assert.equal(service.currentView(c).reading,false);
});

test('鸿蒙卡片展示只绑定正文与跳转，未知账号不显示缓存，任意日期支持已过天数',()=>{
 const f=harmonyWidgetFixture(),state={owner:1,item:{id:4,type:'chat',target:'notes',text:'消息'},peer:{name:'对方'},countdown:null,unreadCount:2};
 const chat=f.widgetView(state,1,'moon',false);assert.equal(chat.target,'chat');assert.equal(chat.itemType,'chat');assert.equal(chat.hasItem,true);assert.equal(chat.preset,'moon');assert.equal(chat.caption,'还有 2 条未读');
 assert.notEqual(f.widgetView(state,2,'rose',false).body,'消息');assert.equal(f.widgetView(state,0,'moon',false).owner,0);assert.equal(f.validWidgetTarget('https://evil.example'),'notes');
 state.item=null;state.countdown={title:'相见的日子',day:'2026-11-18',days:-1};assert.equal(f.widgetView(state,1,'rose',false).body,'已经 1 天');assert.equal(f.widgetView(state,1,'rose',false).target,'notes');assert.equal(JSON.stringify(chat).includes('cookie'),false);
});
test('鸿蒙卡片后台请求禁重定向，已读校验账号，退出清认证与背景，旧响应不回写',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'123');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 assert.equal(service.currentView(c).body,'给你的一点想念');assert.equal(f.requests[0].configuration.transfer.autoRedirect,false);assert.ok(f.pushed.every(row=>!JSON.stringify(row.data).includes('session=')));
 const before=f.requests.length;await service.refresh(c,{action:'read',type:'note',id:'1',owner:'2'});assert.equal(f.requests.length,before);
 await service.refresh(c,{action:'read',type:'note',id:'1',owner:'1'});assert.equal(f.requests.at(-1).method,'POST');assert.deepEqual(JSON.parse(f.requests.at(-1).content),{type:'note',id:1});
 let release;const wait=new Promise(resolve=>release=resolve);f.setFetch(async()=>{await wait;return {owner:1,item:{id:9,type:'note',text:'旧正文'},peer:null,unreadCount:1,updatedAt:20};});const task=service.refresh(c);await new Promise(resolve=>setImmediate(resolve));const point=f.pushed.length;service.session(c,0,'');release();await task;
 assert.equal(service.auth(c).owner,0);assert.equal(service.currentView(c).owner,0);assert.ok(f.pushed.slice(point).every(row=>row.data.body!=='旧正文'));assert.equal(service.auth(c).cookie,'');
});
test('鸿蒙卡片401清理会话，网络错误保留本人缓存并标示未同步，无卡片不轮询',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.session(c,1,'session='+'b'.repeat(64));await service.refresh(c);assert.equal(f.requests.length,0);
 service.add(c,'8');await service.refresh(c);f.setFetch(async()=>({status:302}));await service.refresh(c);assert.equal(service.currentView(c).body,'给你的一点想念');assert.match(service.currentView(c).caption,/暂未同步/);
 f.setFetch(async()=>({status:401}));await service.refresh(c);assert.equal(service.auth(c).owner,0);assert.equal(service.currentView(c).hasItem,false);
});
test('鸿蒙手动刷新立即显示进度、合并同账号请求，外观保存及退出隔离',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'12');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 let release;const before=f.requests.length;f.setFetch(()=>new Promise(resolve=>{release=()=>resolve({owner:1,item:null,peer:null,countdown:null,unreadCount:0,updatedAt:5});}));
 const first=service.refresh(c,undefined,true);await new Promise(resolve=>setImmediate(resolve));assert.equal(service.currentView(c).refreshing,true);assert.match(service.currentView(c).caption,/正在刷新/);
 const second=service.refresh(c,undefined,true);assert.equal(f.requests.length,before+1);release();await Promise.all([first,second]);assert.equal(service.currentView(c).refreshing,false);
 assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:0,mode:'custom',color:'#123456'})),true);assert.equal(service.currentView(c).textColor,'#123456');assert.equal(service.currentView(c).overlayColor,'#00FFFFFF');
 assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:90,mode:'custom',color:'bad'})),false);assert.equal(service.preset(c,'moon'),true);assert.equal(service.currentView(c).textColor,'#123456');
 service.session(c,0,'');assert.equal(service.currentView(c).textColor,'#30252C');assert.equal(JSON.parse(service.snapshot(c)).mode,'auto');
});

test('鸿蒙外观等待宿主确认，旧发布不会覆盖后选颜色，更新失败允许重试',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'18');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 let release,blocked=false;f.setUpdate(async()=>{if(!blocked){blocked=true;await new Promise(resolve=>release=resolve);}});
 const old=service.publish(c);await new Promise(resolve=>setImmediate(resolve));let finished=false;
 const saved=service.saveAppearance(c,JSON.stringify({overlay:0,mode:'custom',color:'#19bfe3'})).then(result=>{finished=true;return result;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false);release();await old;assert.equal(await saved,true);assert.equal(f.pushed.at(-1).data.textColor,'#19bfe3');assert.equal(f.pushed.at(-1).data.overlayColor,'#00FFFFFF');
 f.setUpdate(async()=>{throw Error('host unavailable');});assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:10,mode:'custom',color:'#123456'})),false);
 f.setUpdate(async()=>{});assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:10,mode:'custom',color:'#123456'})),true);assert.equal(f.pushed.at(-1).data.textColor,'#123456');
 const style=JSON.parse(f.files.get('/private/widget-appearance-18.json'));style.photoOwner=1;style.samplesCropped=true;style.samples=[0,0,0,255];f.files.set('/private/widget-appearance-18.json',JSON.stringify(style));
 assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:0,mode:'auto',color:'#123456'})),true);assert.equal(f.pushed.at(-1).data.textColor,'#FFFFFF');
 style.samples=[255,255,255,255];f.files.set('/private/widget-appearance-18.json',JSON.stringify(style));assert.equal(await service.saveAppearance(c,JSON.stringify({overlay:0,mode:'auto',color:'#123456'})),true);assert.equal(f.pushed.at(-1).data.textColor,'#30252C');
});

test('鸿蒙标题正文底部分区配色，旧单色配置兼容且长消息不预截断',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'19');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 f.files.set('/private/widget-appearance-19.json',JSON.stringify({mode:'custom',color:'#123456',overlay:12}));assert.equal(service.currentView(c).titleColor,'#123456');assert.equal(service.currentView(c).captionColor,'#123456');
 const colors={overlay:0,mode:'custom',color:'#FFFFFF',titleColor:'#FFD0DF',captionColor:'#D2F3DF'};
 assert.equal(await service.saveAppearance(c,JSON.stringify(colors)),true);const pushed=f.pushed.at(-1).data;assert.deepEqual([pushed.titleColor,pushed.textColor,pushed.captionColor],['#FFD0DF','#FFFFFF','#D2F3DF']);
 assert.equal(JSON.parse(service.snapshot(c)).titleColor,'#FFD0DF');assert.equal(await service.saveAppearance(c,JSON.stringify({...colors,titleColor:'invalid'})),false);assert.equal(service.currentView(c).titleColor,'#FFD0DF');
 const style=JSON.parse(f.files.get('/private/widget-appearance-19.json'));style.mode='auto';style.photoOwner=1;style.samplesCropped=true;style.samples=Array.from({length:256},(_,i)=>Math.floor(i/16)<4||Math.floor(i/16)>=12?[255,255,255,255]:[0,0,0,255]).flat();f.files.set('/private/widget-appearance-19.json',JSON.stringify(style));
 assert.deepEqual([service.currentView(c).titleColor,service.currentView(c).textColor,service.currentView(c).captionColor],['#63364E','#FFFFFF','#264A40']);
 const text='一起慢慢走，'.repeat(100)+'最后一句也要保留';f.setFetch(async()=>({owner:1,item:{id:23,type:'note',text,target:'notes'},peer:null,countdown:null,unreadCount:1,updatedAt:88}));await service.refresh(c);assert.equal(service.currentView(c).body,text);assert.equal(service.currentView(c).compact,true);
 service.session(c,0,'');assert.equal(service.currentView(c).compact,false);assert.notEqual(service.currentView(c).titleColor,colors.titleColor);
});

test('鸿蒙刷新完成发布期间再次点击仍会发起下一次刷新，不遗留加载状态',async()=>{
 const f=harmonyWidgetFixture(),service=f.HarmonyWidget,c=f.context;service.add(c,'15');service.session(c,1,'session='+'a'.repeat(64));await service.refresh(c);
 let releaseUi,blocked=false;f.setUpdate(async(_id,data)=>{if(!data.refreshing&&!blocked){blocked=true;await new Promise(resolve=>releaseUi=resolve);}});
 const before=f.requests.length,first=service.refresh(c,undefined,true);for(let n=0;!releaseUi&&n<10;n++)await new Promise(resolve=>setImmediate(resolve));assert.ok(releaseUi);
 const second=service.refresh(c,undefined,true);releaseUi();await Promise.all([first,second]);assert.equal(f.requests.length,before+2);assert.equal(service.currentView(c).refreshing,false);
});

test('鸿蒙卡片冷启动和热启动从系统params字符串取路由，不接受外站目标',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/entryability/EntryAbility.ets','utf8').replace(/^import .*;\r?\n/gm,''),{mode:'transform'}).replaceAll('export default ','');const values=new Map();const Entry=new Script(source+';EntryAbility;').runInNewContext({UIAbility:class{},AppStorage:{setOrCreate:(k,v)=>values.set(k,v)}}),ability=new Entry();
 ability.onCreate({parameters:{params:JSON.stringify({widgetTarget:'chat',widgetOwner:'2'})}});let route=JSON.parse(values.get('ourdaysWidgetRoute'));assert.equal(route.target,'chat');assert.equal(route.owner,2);
 ability.onNewWant({parameters:{params:JSON.stringify({widgetTarget:'notes',widgetOwner:'2'})}});route=JSON.parse(values.get('ourdaysWidgetRoute'));assert.equal(route.target,'notes');
 const before=values.get('ourdaysWidgetRoute');ability.onNewWant({parameters:{params:JSON.stringify({widgetTarget:'https://evil.example',widgetOwner:'2'})}});assert.equal(values.get('ourdaysWidgetRoute'),before);
});

test('鸿蒙 HAP 清单与 Android 隔离，发布、导入和下载保留哈希及旧包',async()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'ourdays-harmony-'));
 const source=path.join(dir,'source'),target=path.join(dir,'target'),file=path.join(dir,'fixture.hap');
 const bytes=Buffer.from([0x50,0x4b,0x03,0x04,1,2,3,4]);writeFileSync(file,bytes);
 const run=(script,args)=>{const result=spawnSync(process.execPath,['scripts/'+script,...args],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);};
 let server;
 try{
  run('publish-app.mjs',[file,source,'10801','1.8.0','鸿蒙测试','harmony']);
  run('import-app-release.mjs',[source,target]);
  const info=JSON.parse(readFileSync(path.join(target,'harmony.json'),'utf8'));
  const {app}=JSON.parse(readFileSync('apps/harmony/AppScope/app.json5','utf8'));
  assert.equal(info.packageId,app.bundleName);
  assert.throws(()=>validateRelease({...info,packageId:'xyz.ourdays.harmony'},'harmony'));
  assert.equal(validateRelease(info,'harmony').packageId,'xyz.ourdays.suisuitongye');
  assert.throws(()=>validateRelease(info,'android'));assert.throws(()=>releaseDefinition('__proto__'));
  assert.throws(()=>validateRelease({...info,filename:'../bad.hap'},'harmony'));
  assert.throws(()=>validateRelease({...info,parts:[]},'harmony'));
  const route=appUpdates(target);
  server=createServer((req,res)=>{try{route(req,res,new URL(req.url,'http://localhost'));}catch(error){res.writeHead(error.status||500);res.end();}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  assert.deepEqual(await (await fetch(origin+'/api/app/update')).json(),{available:false});
  assert.deepEqual(await (await fetch(origin+'/api/app/update?platform=windows')).json(),{available:false});
  const update=await (await fetch(origin+'/api/app/update?platform=harmony')).json();assert.equal(update.packageId,'xyz.ourdays.suisuitongye');
  const response=await fetch(origin+update.downloadUrl);assert.equal(response.headers.get('content-type'),'application/octet-stream');
  assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),info.sha256);
  const head=await fetch(origin+update.downloadUrl,{method:'HEAD'});assert.equal(head.headers.get('content-length'),String(bytes.length));assert.equal((await head.arrayBuffer()).byteLength,0);
  writeFileSync(file,Buffer.from([0x50,0x4b,0x03,0x04,4,3,2,1]));
  const repeat=spawnSync(process.execPath,['scripts/publish-app.mjs',file,target,'10801','1.8.0','test','harmony'],{encoding:'utf8'});assert.notEqual(repeat.status,0);assert.deepEqual(readFileSync(path.join(target,info.filename)),bytes);
 }finally{if(server)await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});}
});

test('鸿蒙客户端隐藏客户端下载，网页和旧客户端行为保持原状',()=>{
 const source=readFileSync('public/client-downloads.js','utf8');
 for(const [ua,hidden] of [['Mozilla/5.0 OurDaysHarmony/10801',true],['OurDaysAndroid/10811',true],['OurDaysWindows/10804',true],['Mozilla/5.0 OpenHarmony Phone',false]]){
  const nodes=new Map();const $=name=>{if(!nodes.has(name))nodes.set(name,{});return nodes.get(name);};
  new Script(source).runInNewContext({navigator:{userAgent:ua},$});assert.equal(nodes.get('#client-downloads').hidden,hidden);
 }
});

test('鸿蒙文档启动适配兼容旧网页，但不影响外站和子框架',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8'),{mode:'transform'}).replaceAll('export const','const');
 const bootstrap=new Script(source+';HARMONY_BOOTSTRAP;').runInNewContext({});
 for(const [origin,main,enabled] of [['https://love.11215739.xyz:11961',true,true],['https://evil.example',true,false],['https://love.11215739.xyz:11961',false,false]]){
  const styles=[],navigator={userAgent:'Mozilla/5.0 OpenHarmony'},window={};window.top=main?window:{};
  new Script(bootstrap).runInNewContext({location:{origin},window,navigator,MutationObserver:class{observe(){}},document:{querySelectorAll:()=>[],getElementById:()=>null,createElement:()=>({}),documentElement:{append:style=>styles.push(style)},addEventListener:()=>{}}});
  assert.equal(navigator.userAgent.includes('OurDaysHarmony/10922'),enabled);assert.equal(styles.length,enabled?1:0);
  if(enabled){assert.match(navigator.userAgent,/OurDaysAndroid\/10811/);assert.equal(styles[0].rel,'stylesheet');assert.equal(styles[0].href,'https://love.11215739.xyz:11961/__ourdays_harmony__/appearance.css?build=10922');}
 }
});

test('鸿蒙内置CSS仅拦截指定同源GET子资源，遵守服务器style-src self',()=>{
 const page=readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8');
 const constants=new Script(stripTypeScriptTypes(page,{mode:'transform'}).replaceAll('export const','const')+';({HARMONY_APPEARANCE,HARMONY_STYLE_PATH});').runInNewContext({});
 const config=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/ClientConfig.ets','utf8'),{mode:'transform'}).replaceAll('export ','');
 const commandPath=new Script(config+';commandPath;').runInNewContext({});
 const source=readFileSync('apps/harmony/entry/src/main/ets/pages/Index.ets','utf8'),method=source.slice(source.indexOf('  private appearance('),source.indexOf('  private intercept('));
 const code=stripTypeScriptTypes('class Harness {'+method+'}\nHarness;',{mode:'transform'});
 class Response{setResponseData(value){this.body=value;}setResponseMimeType(value){this.mime=value;}setResponseEncoding(value){this.encoding=value;}setResponseCode(value){this.status=value;}setReasonMessage(){}setResponseHeader(value){this.headers=value;}}
 const Harness=new Script(code).runInNewContext({...constants,commandPath,WebResourceResponse:Response});
 for(const [url,verb,main,allowed] of [
  ['https://love.11215739.xyz:11961/__ourdays_harmony__/appearance.css?build=10922','GET',false,true],
  ['https://evil.example/__ourdays_harmony__/appearance.css','GET',false,false],
  ['https://love.11215739.xyz:11961/style.css','GET',false,false],
  ['https://love.11215739.xyz:11961/__ourdays_harmony__/appearance.css','POST',false,false],
  ['https://love.11215739.xyz:11961/__ourdays_harmony__/appearance.css','GET',true,false]]){
  const response=new Harness().appearance({getRequestUrl:()=>url,getRequestMethod:()=>verb,isMainFrame:()=>main});
  assert.equal(!!response,allowed);if(response){assert.equal(response.status,200);assert.equal(response.mime,'text/css');assert.equal(response.encoding,'UTF-8');assert.match(response.body,/\.ourdays-scroll-layer\{position:fixed/);assert.match(response.body,/#client-downloads,#android-update-entry/);}
 }
});

test('鸿蒙加载后补注入复用已安装适配，丢失样式可恢复',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8'),{mode:'transform'}).replaceAll('export const','const');
 const bootstrap=new Script(source+';HARMONY_BOOTSTRAP;').runInNewContext({});
 let style=null,appends=0,observers=0,refreshes=0;
 const window={dispatchEvent:()=>refreshes++};window.top=window;
 const context=createContext({location:{origin:'https://love.11215739.xyz:11961'},window,navigator:{userAgent:'OurDaysHarmony/10922'},Event:class{},MutationObserver:class{constructor(){observers++;}observe(){}},document:{getElementById:()=>style,createElement:()=>({}),documentElement:{append:node=>{style=node;appends++;}},querySelectorAll:()=>[],addEventListener:()=>{}}});
 const run=()=>new Script(bootstrap).runInContext(context);
 run();assert.equal(window.__ourdaysHarmonyBootstrap,'10922');assert.equal(appends,1);const initialObservers=observers;
 run();assert.equal(appends,1);assert.equal(observers,initialObservers);assert.equal(refreshes,1);
 style=null;run();assert.equal(appends,2);assert.equal(observers,initialObservers);
});

test('鸿蒙日历随原生可用高度、导航高度和月份行数重新分配空间',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8'),{mode:'transform'}).replaceAll('export const','const');
 const layout=new Script(source+';HARMONY_LAYOUT;').runInNewContext({});
 const vars=new Map(),listeners={},frames=[],attrs=new Map();const attr={getAttribute:key=>attrs.get(key),setAttribute:(key,value)=>attrs.set(key,value)};let rows=6,navigationHeight=64;
 const style={getPropertyValue:key=>vars.get(key),setProperty:(key,value)=>vars.set(key,value)};
 const box=height=>({hidden:false,getBoundingClientRect:()=>({height})});
 const grid={get children(){return Array(rows*7).fill({});}},toolbar=box(70),week=box(30),note=box(20);
 const calendar={...box(0),children:[toolbar,week,grid,note],querySelector:()=>grid};
 const workspace={getBoundingClientRect:()=>({top:140}),querySelector:()=>calendar};
 const nav={getBoundingClientRect:()=>({height:navigationHeight,top:parseInt(vars.get('--ourdays-viewport-height'))-navigationHeight})};
 const nodes={'.view-switch':nav,'#calendar-view':{getAttribute:()=> 'true'},'.workspace':workspace,':scope>.bottom':box(24),':scope>#status':null};
 const app={...attr,hidden:false,classList:{contains:()=>true},querySelector:selector=>nodes[selector]};
 const window={innerWidth:393,innerHeight:800,visualViewport:{height:760,addEventListener:()=>{}},__ourdaysViewport:{width:393,height:720},addEventListener:(name,fn)=>listeners[name]=fn};
 new Script(layout).runInNewContext({window,document:{documentElement:{style,...attr},querySelector:()=>app,querySelectorAll:()=>[],addEventListener:()=>{}},MutationObserver:class{observe(){}},requestAnimationFrame:fn=>{frames.push(fn);return frames.length;},getComputedStyle:()=>({display:'block'})});
 const flush=()=>{while(frames.length)frames.shift()();};flush();
 assert.equal(vars.get('--ourdays-viewport-height'),'720px');
 assert.equal(vars.get('--ourdays-nav-height'),'64px');
 assert.equal(vars.get('--ourdays-calendar-height'),'488px');
 assert.equal(vars.get('--ourdays-grid-height'),'368px');
 for(rows of [4,5,6]){listeners.resize();flush();assert.equal(vars.get('--ourdays-calendar-rows'),String(rows));}
 window.__ourdaysViewport.height=600;navigationHeight=80;listeners['ourdays-viewport']();flush();
 assert.equal(vars.get('--ourdays-calendar-height'),'352px');
 assert.equal(vars.get('--ourdays-grid-height'),'232px');
});

test('鸿蒙个性设置可切换并保存导航位置，兼容标记不会显示更新选项',()=>{
 const source=readFileSync('public/settings.js','utf8'),code=source.slice(source.indexOf('const harmonyClient=')),nodes=new Map(),radios=[{value:'top'},{value:'bottom'}];let bottom=false,saved='bottom';
 const $=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,classList:{toggle:(_name,value)=>bottom=value},showModal:()=>{}});return nodes.get(id);};
 new Script(code).runInNewContext({navigator:{userAgent:'OurDaysHarmony/10802 OurDaysAndroid/10811'},$,menuOpen:()=>{},document:{querySelectorAll:()=>radios},localStorage:{getItem:()=>saved,setItem:(_key,value)=>saved=value}});
 assert.equal($('#system-personalization').hidden,false);assert.equal($('#android-update-entry').hidden,true);assert.equal($('#system-menu-description').textContent,'个性设置');assert.equal(bottom,true);
 radios[0].checked=true;radios[0].onchange();assert.equal(bottom,false);assert.equal(saved,'top');
});

test('鸿蒙旧网页录音链接移除拖拽地址，移动不结束录音且取消点击仍可用',async()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8'),{mode:'transform'}).replaceAll('export const','const');
 const bootstrap=new Script(source+';HARMONY_BOOTSTRAP;').runInNewContext({});
 const listeners={},attrs=new Map([['href','/app/record-voice']]);let changed,prevented=false,stopped=false;
 const node={getAttribute:name=>attrs.has(name)?attrs.get(name):null,removeAttribute:name=>attrs.delete(name),closest:()=>node,draggable:true};
 const window={location:{}};window.top=window;
 new Script(bootstrap).runInNewContext({location:{origin:'https://love.11215739.xyz:11961'},window,navigator:{userAgent:'OpenHarmony'},queueMicrotask,MutationObserver:class{constructor(fn){changed=fn;}observe(){}},document:{getElementById:()=>null,createElement:()=>({}),documentElement:{append:()=>{}},querySelectorAll:selector=>selector.includes("data-widget-background")?[]:[node],addEventListener:(name,fn)=>listeners[name]=fn}});
 assert.equal(attrs.has('href'),false);assert.equal(node.draggable,false);
 listeners.dragstart({target:node,preventDefault:()=>prevented=true,stopPropagation:()=>stopped=true});assert.equal(prevented,true);assert.equal(stopped,true);assert.equal(window.location.href,undefined);
 listeners.click({target:node,defaultPrevented:true});await new Promise(resolve=>setImmediate(resolve));assert.equal(window.location.href,undefined);
 attrs.set('href','/app/cancel-voice');changed();assert.equal(attrs.has('href'),false);
 listeners.click({target:node,defaultPrevented:false});await new Promise(resolve=>setImmediate(resolve));assert.equal(window.location.href,'/app/cancel-voice');
 attrs.set('href','https://evil.example');changed();window.location.href='unchanged';listeners.click({target:node,defaultPrevented:false});await new Promise(resolve=>setImmediate(resolve));assert.equal(window.location.href,'unchanged');
});

test('Web麦克风只在本站前台取得系统授权后放行，外站和摄像头请求拒绝',async()=>{
 const source=readFileSync('apps/harmony/entry/src/main/ets/pages/Index.ets','utf8');
 const methods=source.slice(source.indexOf('  private cancelWebPermission()'),source.indexOf('  private personalize()'));
 const code=stripTypeScriptTypes('class Harness { webPermissionGeneration=0;webPermission=undefined;foreground=true;isTrusted(){return true;}context(){return {};}toast(){};'+methods+'}\nHarness;',{mode:'transform'});
 for(const [origin,resources,auth,allowed,shown,settingAuth] of [['https://love.11215739.xyz:11961',['TYPE_AUDIO_CAPTURE'],0,true],['https://evil.example',['TYPE_AUDIO_CAPTURE'],0,false],['https://love.11215739.xyz:11961',['TYPE_VIDEO_CAPTURE'],0,false],['https://love.11215739.xyz:11961',['TYPE_AUDIO_CAPTURE'],-1,false,true],['https://love.11215739.xyz:11961',['TYPE_AUDIO_CAPTURE'],-1,true,false,0],['https://love.11215739.xyz:11961',['TYPE_AUDIO_CAPTURE'],-1,false,false,-1]]){
  let grants=0,denied=0,requests=0,settings=0;
  const Class=new Script(code).runInNewContext({trusted:value=>value==='https://love.11215739.xyz:11961',abilityAccessCtrl:{createAtManager:()=>({requestPermissionsFromUser:async()=>{requests++;return {authResults:[auth],dialogShownResults:shown===undefined?undefined:[shown]};},requestPermissionOnSetting:async()=>{settings++;return [settingAuth];}})}});
  const request={getOrigin:()=>origin,getAccessibleResource:()=>resources,deny:()=>denied++,grant:values=>{assert.equal(values.join(','),'TYPE_AUDIO_CAPTURE');grants++;}};
  await new Class().grantWebMicrophone(request);assert.equal(grants,allowed?1:0);assert.equal(denied,allowed?0:1);if(origin==='https://evil.example'||resources[0]==='TYPE_VIDEO_CAPTURE')assert.equal(requests,0);assert.equal(settings,shown===false?1:0);
 }
});

// Execute the actual recorder state machine with fake OS services. This checks
// cancellation/permission races; it is not an ArkTS compiler or device test.
function recorderFixture({settingStatus=0}={}){
 let permissionResolve,prepareResolve;let delayPrepare=false,now=0;const messages=[],calls=[],files=new Map();let nextFd=1;
 const permissions=new Promise(resolve=>{permissionResolve=resolve;});
 const fs={OpenMode:{READ_WRITE:1,CREATE:2,TRUNC:4,READ_ONLY:8},openSync(name){const file={fd:nextFd++,path:name,offset:0};files.set(file.fd,file);return file;},closeSync(file){calls.push('close');files.delete(file.fd??file);},unlinkSync(){calls.push('unlink');},statSync(){return {size:4};},readSync(fd,buffer){const file=files.get(fd),count=Math.min(buffer.byteLength,4-file.offset);new Uint8Array(buffer).fill(7,0,count);file.offset+=count;return count;}};
 const recorder={on(){},async prepare(){calls.push('prepare');if(delayPrepare)await new Promise(resolve=>{prepareResolve=resolve;});},async start(){calls.push('start');},async stop(){calls.push('stop');},async release(){calls.push('release');}};
 const mocks={abilityAccessCtrl:{createAtManager:()=>({requestPermissionsFromUser:()=>permissions,requestPermissionOnSetting:async()=>{calls.push('settings');return [settingStatus];}})},media:{createAVRecorder:async()=>recorder,AudioSourceType:{AUDIO_SOURCE_TYPE_MIC:1},CodecMimeType:{AUDIO_AAC:1},ContainerFormatType:{CFT_MPEG_4A:1}},fs,util:{Base64Helper:class{encodeToStringSync(bytes){return Buffer.from(bytes).toString('base64');}}}};
 let source=readFileSync('apps/harmony/entry/src/main/ets/common/NativeVoiceRecorder.ets','utf8').replace(/^import .*;\r?\n/gm,'');
 source=stripTypeScriptTypes(source,{mode:'transform'}).replace('export class NativeVoiceRecorder','class NativeVoiceRecorder');
 const sandbox=createContext({...mocks,Date:{now:()=>now},setInterval:()=>1,clearInterval:()=>{}});
 const Class=new Script(source+'\nNativeVoiceRecorder;').runInContext(sandbox);
 const instance=new Class({cacheDir:'/cache'},async value=>{messages.push(value);},()=>true);
 return {instance,messages,calls,files,grant:()=>permissionResolve({authResults:[0]}),deny:()=>permissionResolve({authResults:[-1],dialogShownResults:[true]}),previouslyDenied:()=>permissionResolve({authResults:[-1],dialogShownResults:[false]}),delay:()=>{delayPrepare=true;},prepared:()=>prepareResolve(),time:value=>{now=value;},flush:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('录音授权等待期间取消不会打开麦克风',async()=>{
 const f=recorderFixture();f.instance.start();await f.flush();f.instance.cancel();f.grant();await f.flush();
 assert.ok(!f.calls.includes('start'));assert.equal(f.files.size,0);assert.equal(f.messages.at(-1).cancelled,true);
});
test('系统授权面板导致的暂时后台不取消首次录音',async()=>{
 const f=recorderFixture();f.instance.start();await f.flush();f.instance.background();f.grant();await f.flush();
 assert.ok(f.calls.includes('start'));assert.equal(f.messages[0].recording,true);f.instance.cancel();await f.flush();assert.equal(f.files.size,0);
});
test('录音 prepare 等待期间取消会释放文件和录音器',async()=>{
 const f=recorderFixture();f.delay();f.instance.start();f.grant();await f.flush();f.instance.cancel();f.prepared();await f.flush();
 assert.ok(!f.calls.includes('start'));assert.equal(f.files.size,0);assert.ok(f.calls.includes('release'));assert.equal(f.messages.at(-1).cancelled,true);
});
test('拒绝授权不录音；正常结束输出与 Android 一致的语音结果',async()=>{
 const denied=recorderFixture();denied.instance.start();denied.deny();await denied.flush();assert.ok(denied.messages.at(-1).error);assert.ok(!denied.calls.includes('start'));
 const f=recorderFixture();f.instance.start();f.grant();await f.flush();assert.equal(f.messages[0].recording,true);
 f.time(1500);f.instance.finish();await f.flush();assert.equal(f.messages.at(-1).data,'BwcHBw==');assert.equal(f.messages.at(-1).duration,1.5);assert.equal(f.files.size,0);assert.ok(f.calls.includes('stop'));assert.ok(f.calls.includes('unlink'));
});

test('历史麦克风拒绝通过系统设置再次征求同意，同意才启动录音',async()=>{
 for(const settingStatus of [0,-1]){
  const f=recorderFixture({settingStatus});f.instance.start();f.previouslyDenied();await f.flush();
  assert.ok(f.calls.includes('settings'));assert.equal(f.calls.includes('start'),settingStatus===0);
  if(settingStatus===0){assert.equal(f.messages[0].recording,true);f.instance.cancel();await f.flush();}else assert.ok(f.messages[0].error);
 }
 const fresh=recorderFixture();fresh.instance.start();fresh.deny();await fresh.flush();assert.ok(!fresh.calls.includes('settings'));assert.ok(!fresh.calls.includes('start'));
 const cancelled=recorderFixture();cancelled.instance.start();await cancelled.flush();cancelled.instance.cancel();cancelled.previouslyDenied();await cancelled.flush();assert.ok(!cancelled.calls.includes('settings'));assert.ok(!cancelled.calls.includes('start'));
});


test('鸿蒙回忆录滚条位于框外右侧，窄边距不越界，弹窗仍位于框内',()=>{
 const source=stripTypeScriptTypes(readFileSync('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets','utf8'),{mode:'transform'}).replaceAll('export const','const');
 const script=new Script(source+';HARMONY_SCROLLBARS;').runInNewContext({});
 const paint=script.slice(script.indexOf(' const paint='),script.indexOf(' const sizes='));
 const host={},layer={getBoundingClientRect:()=>({left:0,top:0})};
 const context=createContext({document:{body:host,scrollingElement:{}},getComputedStyle:()=>({overflowY:'auto',overflowX:'hidden'}),viewport:()=>({width:390,height:780}),create:()=>{throw Error('Unexpected creation');},getLayer:()=>layer});
 const run=new Script(paint+';paint;').runInContext(context);
 for(const [id,right,expected] of [['memoir',370,374],['memoir',389,383],['memos-dialog',370,361],['chat-history-dialog',370,361]]){
  const node={id,clientHeight:500,scrollHeight:1500,scrollTop:500,closest:()=>null},bar={host,layer,rail:{style:{}},thumb:{style:{}}},entry={y:bar};
  run(node,entry,'y',{top:100,bottom:600,left:20,right});
  assert.match(bar.rail.style.cssText,new RegExp('^left:'+expected+'px;'));
  assert.equal(bar.rail.hidden,false);assert.ok(bar.travel>0);assert.equal(bar.max,1000);
  node.scrollHeight=500;run(node,entry,'y',{top:100,bottom:600,left:20,right});assert.equal(bar.rail.hidden,true);
 }
});


test('鸿蒙多张卡片的配色、倒计时与下一张模板互不覆盖',async()=>{
 const f=harmonyWidgetFixture(),s=f.HarmonyWidget,c=f.context;s.session(c,1,'session='+'a'.repeat(64));s.add(c,'501');s.add(c,'502');f.setFetch(async()=>({owner:1,item:null,peer:null,countdown:null,unreadCount:0,updatedAt:1}));await s.refresh(c);
 assert.equal(s.select(c,'501'),true);await s.saveAppearance(c,JSON.stringify({overlay:0,mode:'custom',color:'#112233'}));assert.equal(s.saveSettings(c,JSON.stringify({customDay:'2030-01-01',title:'一起看海'})),true);
 s.select(c,'502');await s.saveAppearance(c,JSON.stringify({overlay:20,mode:'custom',color:'#DDCCBB'}));s.saveSettings(c,JSON.stringify({customDay:'2031-01-01',title:'一起看雪'}));
 assert.equal(s.currentView(c,'501').textColor,'#112233');assert.equal(s.currentView(c,'502').textColor,'#DDCCBB');assert.equal(s.currentView(c,'501').title,'一起看海');assert.equal(s.currentView(c,'502').title,'一起看雪');
 s.select(c,'new');s.preset(c,'moon');s.saveSettings(c,JSON.stringify({customDay:'2032-01-01',title:'新的期待'}));s.add(c,'503');assert.equal(s.currentPreset(c,'503'),'moon');assert.equal(s.currentView(c,'503').title,'新的期待');assert.notEqual(s.currentPreset(c,'501'),'moon');assert.equal(s.select(c,'unknown'),false);
 s.session(c,2,'session='+'b'.repeat(64));assert.equal(s.settings(c,'501'),'');assert.notEqual(s.currentView(c,'501').title,'一起看海');assert.notEqual(s.currentView(c,'501').textColor,'#112233');
});

test('鸿蒙连续换图使用不同图片绑定，裁剪范围按原图比例保存且缩略图不降低卡片清晰度',async()=>{
 const f=harmonyWidgetFixture(),s=f.HarmonyWidget,c=f.context;s.session(c,1,'session='+'a'.repeat(64));s.add(c,'601');s.select(c,'601');await s.refresh(c);
 await s.savePhoto(c,'/selected/one',{x:.5,y:0,side:1},'601');const first=f.pushed.at(-1).data.photo;
 assert.match(first,/^memory:\/\/background-/);assert.ok(f.imageOps.some(row=>row.crop?.x===1000&&row.crop?.size.width===1000));assert.ok(f.imageOps.some(row=>row.packed?.width===768&&row.quality===96));assert.ok(f.imageOps.some(row=>row.packed?.width===256&&row.quality===85));
 await s.savePhoto(c,'/selected/two',{x:0,y:.25,side:.5},'601');const second=f.pushed.at(-1).data.photo;assert.notEqual(first,second);assert.ok(f.imageOps.some(row=>row.crop?.x===0&&row.crop?.y===250&&row.crop?.size.width===500));assert.equal(Object.keys(f.pushed.at(-1).data.formImages)[0],second.slice('memory://'.length));
});


test('鸿蒙消息排版只选择完整前缀，长文及字体放大不会把未展示尾部带入已读',async()=>{
 const f=harmonyWidgetFixture(),s=f.HarmonyWidget,c=f.context;s.session(c,1,'session='+'a'.repeat(64));s.add(c,'701');
 const items=[{type:'note',id:1,text:'早安',target:'notes'},{type:'chat',id:2,text:'记得吃早餐',target:'chat'},{type:'note',id:3,text:'今天也想你',target:'notes'},{type:'chat',id:4,text:'长消息'.repeat(200),target:'chat'}];
 f.setFetch(async()=>({owner:1,item:items[0],items,peer:null,countdown:null,unreadCount:4,updatedAt:1}));await s.refresh(c);assert.equal(s.currentView(c,'701').canRead,false);
 s.layout(c,'701',240,140,1);await s.publish(c);let v=s.currentView(c,'701');assert.equal(v.canRead,true);assert.deepEqual(JSON.parse(v.readItems).map(row=>row.id),[1,2,3]);assert.match(v.body,/早安/);assert.doesNotMatch(v.body,/长消息/);assert.equal(v.caption,'还有 1 条未展示');
 s.layout(c,'701',240,140,2);await s.publish(c);v=s.currentView(c,'701');assert.equal(JSON.parse(v.readItems).length,2);
 const long=[{type:'note',id:9,text:'第一行\n'.repeat(100),target:'notes'},items[0]];const fit=f.fitWidgetMessages(long,{width:100,height:60,font:1});assert.equal(fit.items.length,0);assert.match(fit.body,/查看全文/);
});

test('鸿蒙已读仅发送当前完成排版的消息，尺寸变化等待确认时拒绝旧操作',()=>{
 const source=readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysCard.ets','utf8'),method=source.slice(source.indexOf('  private readCard('),source.indexOf('  build()')),events=[];
 const Card=new Script(stripTypeScriptTypes('class Card {hasItem=true;reading=false;fitReady=false;fittedCount=2;fitOwner=1;completedSource="old";sourceKey(){return "new";}fittedItems=JSON.stringify([{type:"note",id:5},{type:"chat",id:8}]);owner=1;'+method+'};Card;',{mode:'transform'})).runInNewContext({postCardAction:(_card,event)=>events.push(event),console:{info(){}}}),card=new Card();
 card.readCard();assert.equal(events.length,0);card.fitReady=true;card.readCard();assert.equal(events.length,0);card.completedSource='new';card.readCard();assert.equal(events.length,1);assert.equal(events[0].params.widgetAction,'read-batch');assert.deepEqual(JSON.parse(events[0].params.items),[{type:'note',id:5},{type:'chat',id:8}]);
});


test('鸿蒙字号随完整内容密度浮动，稀疏内容放大而多条内容缩小',()=>{
 const {fitWidgetMessages:fit}=harmonyWidgetFixture(),geometry={width:180,height:110,font:1},row=id=>({id,type:'note',text:'今天也想你呀',target:'notes'}),single=fit([row(1)],geometry),many=fit([row(1),row(2),row(3)],geometry);
 assert.equal(single.font,18);assert.equal(single.items.length,1);assert.equal(many.items.length,3);assert.ok(many.font<single.font);assert.ok(many.font>=13);assert.equal(many.body.split('今天也想你呀').length-1,3);
 const long=fit([{...row(1),text:'第一行\n'.repeat(100)},row(2)],geometry);assert.equal(long.items.length,0);
});


test('鸿蒙表单用实际主题字体高度选完整消息，紧凑留白且未测量不能已读',()=>{
 const source=readFileSync('apps/harmony/entry/src/main/ets/common/WidgetFormFit.ets','utf8').replace(/^import .*;\r?\n/gm,'').replace('export class','class');
 const Fit=new Script(stripTypeScriptTypes(source+';WidgetFormFit;',{mode:'transform'})).runInNewContext();
 const items=[{type:'note',id:1,text:'训练回来洗澡，洗完完洗衣服再晾衣服',target:'notes'},{type:'chat',id:2,text:'早安',target:'chat'}];
 const run=(height,budget=100)=>{const f=new Fit(items,true,budget,120);assert.equal(f.ready,false);assert.equal(f.items.length,0);for(let n=0;!f.ready&&n<40;n++)f.accept(height(f.probeText,f.probeFont));assert.equal(f.ready,true);return f;};
 // Simulate a wider, taller system theme instead of assuming default font metrics.
 const themed=run((text,font)=>Math.ceil(text.length*font/110)*font*1.7);
 assert.equal(themed.topInset,8);assert.ok(themed.items.length>0);assert.ok(Math.ceil(themed.body.length*themed.font/110)*themed.font*1.7+2<=100);assert.ok(themed.body.includes(items[0].text));
 const huge=run(()=>300);assert.equal(huge.items.length,0);
 const boundary=run(()=>99);assert.equal(boundary.items.length,0,'reserve actual bottom pixels');
 const invalid=new Fit(items,true,100,180);invalid.accept(NaN);invalid.accept(0);assert.equal(invalid.ready,false);
});


test('鸿蒙表单忽略旧字号探针及旧消息回调，字体后加载溢出时撤销确认',()=>{
 const source=readFileSync('apps/harmony/entry/src/main/ets/widget/OurDaysCard.ets','utf8'),method=source.slice(source.indexOf('  private measured('),source.indexOf('  private bodySized('));
 const Card=new Script(stripTypeScriptTypes('class Card {probeToken=2;activeSource="current";source="current";sourceKey(){return this.source;}availableHeight=100;fitter;next=0;restarts=0;runKey="old";nextProbe(){this.next++;}beginFit(){this.restarts++;}'+method+'};Card;',{mode:'transform'})).runInNewContext(),card=new Card();
 let accepted=0;card.fitter={ready:false,densityMeasured:false,accept(){accepted++;}};
 card.measured(1,{height:40});assert.equal(accepted,0);card.source='new';card.measured(2,{height:40});assert.equal(accepted,0);
 card.source='current';card.measured(2,{height:40});assert.equal(accepted,1);assert.equal(card.next,1);
 card.fitter.ready=true;card.measured(2,{height:105});assert.equal(card.restarts,1);assert.equal(card.runKey,'');
});
