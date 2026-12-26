// Local-only browser benchmark. Uses the bundled mobile scripts, not real device RAM.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.OURDAYS_PLAYWRIGHT_MODULE||'playwright');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
async function check(browser,origin,platform){
 const harmony=platform==='harmony',mobile=platform!=='web';
 const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1280,height:800},isMobile:mobile,hasTouch:mobile,
  userAgent:'Mozilla/5.0 '+(harmony?'OurDaysHarmony/10922 ':'')+(mobile?'OurDaysAndroid/10910':'')});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
 const session=await page.context().newCDPSession(page);
 await session.send('Performance.enable');
 await page.addInitScript(()=>{
  window.savedStyles=[];
  window.prompt=(key,value)=>{
   if(key==='ourdays-widget:appearance'){savedStyles.push(JSON.parse(value));return value;}
   return key==='ourdays-widget:cards'?JSON.stringify({selected:'1',cards:[{id:'1'},{id:'2',appearance:{preview:'YWJj'}}]}):'';
  };
  window.scans={body:0,calendar:0};
  for(const proto of [Document.prototype,Element.prototype]){
   const select=proto.querySelectorAll;
   proto.querySelectorAll=function(selector){
    if(this===document.body&&selector==='*')scans.body++;
    if(selector.startsWith('#app,.app-topbar'))scans.calendar++;
    return select.call(this,selector);
   };
  }
 });
 const response=await page.request.post(origin+'/api/login',{data:{name:'alice',password:'only-test-password'},headers:{Origin:origin}});
 assert.equal(response.status(),200);
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 await page.waitForSelector('#app:not([hidden])');
 if(mobile){
  let js,css;
  if(harmony){
   const source=require('node:module').stripTypeScriptTypes(read('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets'),{mode:'transform'}).replaceAll('export const','const');
   const embedded=require('node:vm').runInNewContext(source+';({HARMONY_BOOTSTRAP,HARMONY_APPEARANCE})');
   js=embedded.HARMONY_BOOTSTRAP.replaceAll('https://love.11215739.xyz:11961',origin);css=embedded.HARMONY_APPEARANCE;
  }else{
   js=read('apps/android/app/src/main/assets/calendar-layout.js');css=read('apps/android/app/src/main/assets/calendar-layout.css');
  }
  await page.route('**/__ourdays_*/**',r=>r.fulfill({contentType:'text/css',body:css}));
  await page.evaluate(js);
  await page.waitForFunction(()=>document.querySelector('link[id^="ourdays-"]')?.sheet!=null);
 }
 const go=name=>page.evaluate(name=>switchView(name),name);
 const collect=async()=>{
  await session.send('HeapProfiler.collectGarbage');
  const metrics=Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(x=>[x.name,x.value]));
  return {nodes:metrics.Nodes,heapKiB:Math.round(metrics.JSHeapUsedSize/1024),layoutMs:Math.round(metrics.LayoutDuration*1000),scriptMs:Math.round(metrics.ScriptDuration*1000)};
 };
 await go('timeline');await page.waitForSelector('.timeline-card');
 await page.waitForTimeout(350);
 const start=await collect();
 const scans=await page.evaluate(async()=>{
  scans.body=scans.calendar=0;
  for(let i=0;i<60;i++){
   document.querySelector('#memoir').scrollTop+=60;
   await new Promise(requestAnimationFrame);
  }
  return {...scans};
 });
 const end=await collect();
 await go('memos');await page.click('#memo-originals-open');await page.waitForSelector('#memo-originals-list article');
 assert.equal(await page.locator('#memo-originals-list article').count(),180);
 await page.click('#memo-originals-close');await page.waitForTimeout(120);
 await go('notes');await page.evaluate(async()=>{for(let i=0;i<10&&widgetMore;i++)await loadWidgetNotes(true);});
 await page.fill('#widget-note-text','未发送');
 const notes=await page.locator('.widget-note-card').count();
 if(mobile){
  await go('widget');await page.waitForSelector('#widget-card-track');
  assert.equal(await page.evaluate(()=>widgetCardsUrls.length),1);
  await page.evaluate(()=>{$('#widget-overlay').value='32';queueWidgetAppearance();return switchView('chat');});
  assert.equal(await page.evaluate(()=>savedStyles.at(-1)?.overlay),32);
 }
 else await go('chat');
 await page.waitForSelector('.chat-row');
 await page.waitForTimeout(250);
 const messages=await page.locator('.chat-row').count();
 await go('calendar');await page.waitForTimeout(300);
 const hidden=await page.evaluate(()=>({
  originals:$('#memo-originals-list').childElementCount,notes:widgetNotes.length,
  chatNodes:$('#chat-messages').childElementCount,previews:widgetCardsUrls.length
 }));
 const after=await collect();
 console.log(JSON.stringify({platform,scans,layoutMs:end.layoutMs-start.layoutMs,scriptMs:end.scriptMs-start.scriptMs,notes,messages,hidden,retainedNodes:after.nodes,heapKiB:after.heapKiB}));
 assert.equal(notes,180);assert.equal(messages,180);
 assert.deepEqual(hidden,{originals:0,notes:0,chatNodes:0,previews:0});
 assert.ok(scans.body<10&&scans.calendar<10,'unexpected repeated scans while scrolling');
 await go('notes');assert.equal(await page.inputValue('#widget-note-text'),'未发送');
 await go('chat');await page.waitForSelector('.chat-row');
 assert.equal(await page.locator('.chat-row').count(),messages);
 assert.deepEqual(errors,[]);
 await page.context().close();
}
async function main(){
 const {createApplication}=await import('../server.mjs');
 Object.assign(process.env,{USER1_NAME:'alice',USER2_NAME:'bob',USER1_PASSWORD:'only-test-password',USER2_PASSWORD:'only-test-password'});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ourdays-perf-'));
 const {db,server}=createApplication({dataDir:dir});
 let browser;
 try{
  db.exec('BEGIN');
  for(let i=0;i<180;i++){
   const day=new Date(Date.UTC(2020,0,1+i*8)).toISOString().slice(0,10);
   const body='散步时的第'+i+'段回忆。'.repeat(8);
   const id=db.prepare('INSERT INTO memories(day,title,body,author,ledger_id,updated) VALUES(?,?,?,1,1,1)').run(day,'散步',body).lastInsertRowid;
   db.prepare('INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,1,?,1)').run(id,body);
   db.prepare('INSERT INTO chat_messages(ledger_id,sender,kind,text,created) VALUES(1,2,?,?,?)').run('text',body,Date.now()+i);
   db.prepare('INSERT INTO widget_notes(ledger_id,sender,recipient,text,created) VALUES(1,2,1,?,?)').run(body,Date.now()+i);
   db.prepare('INSERT INTO memo_notes(user_id,day,body) VALUES(1,?,?)').run(day,body);
  }
  db.exec('COMMIT');
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;process.env.APP_ORIGIN=origin;
  browser=await chromium.launch({channel:process.platform==='win32'?'msedge':undefined,headless:true});
  for(const platform of ['web','android','harmony'])await check(browser,origin,platform);
 }finally{
  await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));db.close();fs.rmSync(dir,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
