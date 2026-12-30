// Local UI smoke test with a fake recognizer. No personal data or cloud API.
import {chromium} from 'playwright-core';
import {strict as assert} from 'node:assert';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createApplication} from '../server.mjs';
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
const navigation=process.argv.includes('--navigation');
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const dir=mkdtempSync(join(tmpdir(),'books-ui-')),out=mkdtempSync(fileURLToPath(new URL('../../love-app/memoir-ui-',import.meta.url)));
console.log(out);
Object.assign(process.env,{USER1_NAME:'alice',USER2_NAME:'bob',USER1_PASSWORD:'only-test-password',USER2_PASSWORD:'only-test-password'});
const {db,server}=createApplication({dataDir:dir,speechRecognizer:{async short(){throw Error('must not send');}}});
const browser=await chromium.launch(process.env.MEMOIR_CHROMIUM_PATH?{executablePath:process.env.MEMOIR_CHROMIUM_PATH}:{channel:'msedge'});
try{
 for(const year of [2025,2026]){
  const id=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,'沿着海岸去散步','',1,1,1)").run(year+'-06-17').lastInsertRowid;
  for(const a of [1,2])db.prepare("INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,?,'今天海风很轻，一直走到了灯塔。',1)").run(id,a);
  db.prepare("INSERT INTO memory_chat_messages(id,memory_id,position,sender,sender_name,kind,text,data,mime,created) VALUES(?,?,1,1,'小满','audio','',?,'audio/wav',1)").run('voice'+year,id,Buffer.from('mock'));
 }
 if(navigation)for(const year of [2025,2026]){
  const id=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,'夏日','',1,1,1)").run(year+'-07-01').lastInsertRowid;
  db.prepare("INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,1,'短短的一天。',1)").run(id);
 }
 if(navigation)for(let i=0;i<36;i++){
  // June 2026 spans two batches. Both Julys fit on one screen.
  const day=(i<12?'2025':'2026')+'-06-'+String((i<12?i:i-12)+1).padStart(2,'0');
  const author=i===1?2:1;
  const id=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,'散步日记','',?,1,1)").run(i===1?'2025-06-01':day,author).lastInsertRowid;
  db.prepare("INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,?,'今天一起去看了海。',1)").run(id,author);
  if(i<2)for(const sender of [3-author,author]){
   db.prepare("INSERT INTO memory_replies(memory_id,author,body,created) VALUES(?,?,'记得那天一起走过的海边。',1)").run(id,sender);
  }
  if(i>=24)continue;
  db.prepare("INSERT INTO memo_notes(user_id,body,day,title) VALUES(1,'今天的海风很轻。','2026-10-07',?)").run('日记'+i);
  db.prepare("INSERT INTO chat_messages(ledger_id,sender,kind,text,created) VALUES(1,2,'text','晚安',?)").run(Date.now()-i*1000);
 }
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;process.env.APP_ORIGIN=origin;
 for(const [platform,width,height] of [['android',360,740],['harmony',390,844],['web',1280,880]]){
  const mobile=platform!=='web';
  const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,userAgent:'Mozilla/5.0 '+(platform==='harmony'?'OurDaysHarmony/10922 ':'')+(mobile?'OurDaysAndroid/10911':'')});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
  if(navigation&&platform==='android'){
   await page.goto(origin);await page.click('#show-register');
   assert.ok(await page.locator('#login').evaluate(node=>{
    node.scrollTop=150;
    return node.scrollTop>0&&window.scrollY===0&&document.scrollingElement.scrollHeight<=innerHeight+1;
   }));
  }
  const response=await page.request.post(origin+'/api/login',{data:{name:'alice',password:'only-test-password'},headers:{Origin:origin}});
  assert.equal(response.status(),200);await page.goto(origin);await page.waitForSelector('#app:not([hidden])');
  if(mobile){
   let js,css;
   if(platform==='harmony'){
    const code=stripTypeScriptTypes(read('apps/harmony/entry/src/main/ets/common/PageBootstrap.ets'),{mode:'transform'}).replaceAll('export const','const');
    const embedded=runInNewContext(code+';({HARMONY_BOOTSTRAP,HARMONY_APPEARANCE})');
    js=embedded.HARMONY_BOOTSTRAP.replaceAll('https://love.11215739.xyz:11961',origin);css=embedded.HARMONY_APPEARANCE;
   }else{
    js=read('apps/android/app/src/main/assets/calendar-layout.js');css=read('apps/android/app/src/main/assets/calendar-layout.css');
   }
   await page.route('**/__ourdays_*/**',r=>r.fulfill({contentType:'text/css',body:css}));
   await page.evaluate(js);
  }
  if(navigation)await checkNavigation(page,platform,out);
  await page.evaluate(()=>switchView('timeline'));await page.waitForSelector('.timeline-card');
  await page.click('#timeline-directory');await page.click('#timeline-sheet [data-open-book]');
  await page.waitForSelector('#book-start:enabled');await page.screenshot({path:join(out,platform+'.png')});
  await page.check('#book-form [value=year]');await page.uncheck('#book-all');await page.check('#book-all');
  await page.click('#book-themes label:nth-child(5)');await page.check('#book-form [value=pdf]');
  await page.check('#book-form [value=A4]');await page.click('#book-preview');
  await page.waitForSelector('#book-pages .cover');await page.waitForTimeout(250);
  await page.screenshot({path:join(out,platform+'-preview.png')});
  await page.evaluate(()=>history.back());await page.waitForSelector('#book-sample',{state:'hidden'});
  await page.check('#book-lock');await page.fill('#book-password','test-2026');await page.fill('#book-repeat','test-2026');
  await page.click('#book-start');await page.waitForSelector('#book-consent[open]');
  assert.equal(await page.isChecked('#book-legacy'),false);await page.click('#book-skip');
  await page.click('[data-close=book-dialog]');await page.click('#timeline-directory');await page.click('#timeline-sheet [data-open-book]');
  await page.waitForSelector('#book-download:visible',{timeout:55000});
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#book-download')]);
  const archive=new ZipReader(new Uint8ArrayReader(readFileSync(await download.path())),{useWebWorkers:false});
  const list=await archive.getEntries();assert.equal(list.length,5);assert.ok(list.every(e=>e.encrypted));
  const folder=join(out,platform+'-opened');
  for(const file of list){
   assert.ok(/^(打开书架\.html|202[56]年\/岁岁同页 · 202[56]\.(html|pdf))$/.test(file.filename));
   const path=join(folder,file.filename);
   mkdirSync(dirname(path),{recursive:true});
   writeFileSync(path,await file.getData(new Uint8ArrayWriter(),{password:'test-2026'}));
  }
  await archive.close();
  const local=await browser.newPage({offline:true,viewport:{width,height}});
  local.setDefaultTimeout(4000);
  await local.goto(pathToFileURL(join(folder,'打开书架.html')).href);
  assert.equal(await local.locator('.shelves section').count(),2);
  await local.locator('.shelves .cover').first().click();
  await local.waitForSelector('.entry');
  const dates=await local.locator('.heading time').allTextContents();
  assert.equal(dates.length,navigation?14:1);
  for(const day of dates)assert.match(day,/^2025/);
  await local.close();
  assert.deepEqual(errors,[]);console.log(platform,'OK',download.suggestedFilename());await page.close();
 }
}finally{await browser.close();server.closeAllConnections();server.close();db.close();rmSync(dir,{recursive:true,force:true});}

async function checkNavigation(page,platform,out){
 const mobile=platform!=='web';
 const wait=ms=>page.waitForTimeout(ms);
 const go=async name=>{await page.evaluate(v=>switchView(v),name);await wait(280);};
 const capture=name=>page.screenshot({path:join(out,platform+'-'+name+'.png')});
 const active='[data-subpage][open]:not([inert])';
 async function check(id){
  await page.waitForSelector(active+'#'+id);await wait(210);
  assert.equal(await page.locator('dialog[open]').count(),0);
  if(platform==='android'){
   const outer=page.locator(active);
   assert.ok(await outer.evaluate(node=>node.scrollHeight<=node.clientHeight+1),id+' outer scroll');
  }
  const dimensions=await page.locator(active).evaluate(node=>{
   const box=node.getBoundingClientRect();
   return [box.left,box.top,box.width-node.clientWidth,box.height-innerHeight,node.scrollWidth-node.clientWidth];
  });
  assert.ok(dimensions.every(n=>Math.abs(n)<18),id+' '+dimensions);
  const frame=await page.locator(active).boundingBox();
  assert.equal(frame.height,page.viewportSize().height,id);
  assert.ok(Math.abs(frame.width-page.viewportSize().width)<18,id);
 }
 async function back(){
  if(mobile)assert.equal(await page.evaluate(()=>window.backSubpage()),true);
  else await page.goBack();
  await wait(240);
 }
 if(mobile){
  const size=page.viewportSize(),name=await page.textContent('#username');
  await page.setViewportSize({width:320,height:640});
  await page.locator('#username').evaluate(node=>node.textContent='测试较长的用户名是否会挤出顶部的设置按钮');
  await go('calendar');
  const header=page.locator('.app-topbar header');
  assert.ok(await header.evaluate(node=>node.scrollWidth<=node.clientWidth));
  const month=await page.locator('#calendar-month-trigger').boundingBox(),next=await page.locator('#next').boundingBox();
  assert.ok(month.x+month.width<next.x);
  await capture('narrow-calendar');
  await page.locator('#username').evaluate((node,value)=>node.textContent=value,name);
  await page.setViewportSize(size);
 }
 await go('security');
 assert.equal(await page.isVisible('#harmony-memoir'),platform==='harmony');
 if(platform==='harmony'){
  await capture('security');
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#harmony-memoir')]);
  assert.equal(file.suggestedFilename(),'岁月拾忆.html');
  assert.ok(readFileSync(await file.path(),'utf8').includes('沿着海岸去散步'));
 }
 await go('memos');
 if(platform==='android'){
  const panel=page.locator('#memos-dialog');
  await panel.evaluate(async node=>{
   for(let i=0;i<6;i++){node.scrollTop+=30;await new Promise(requestAnimationFrame);}
  });
  await page.waitForSelector('.page-scrollbar.moving',{timeout:900});
  assert.equal(await page.locator('.page-scrollbar').count(),1);
  assert.equal(await page.evaluate(()=>window.scrollY),0);
  assert.ok((await page.locator('.page-scrollbar').boundingBox()).x>=(await panel.evaluate(node=>node.getBoundingClientRect().right)));
  await capture('memo-scroll');
  await panel.evaluate(node=>node.scrollTop=0);
 }
 await page.click('#memo-originals-open');await check('memo-originals-dialog');
 const originals=page.locator(platform==='android'?'#memo-originals-dialog > [data-page-scroll]':'#memo-originals-dialog');
 await originals.evaluate(async node=>{
  for(let i=0;i<9;i++){node.scrollTop+=55;await new Promise(requestAnimationFrame);}
 });
 if(mobile){
  await page.waitForSelector('.page-scrollbar.moving',{timeout:900});
  await wait(700);
  assert.equal(await page.locator('.page-scrollbar').evaluate(e=>getComputedStyle(e).opacity),'0');
 }
 await capture('originals');
 const pos=await originals.evaluate(e=>e.scrollTop);
 assert.ok(pos>0);
 assert.equal(await originals.locator('.memo-diary-day h3').count(),1);
 const entries=originals.locator('.memo-diary-entry');
 const visible=await entries.evaluateAll(rows=>rows.findIndex(row=>{
  const {top,bottom}=row.getBoundingClientRect();return top>120&&bottom<innerHeight-120;
 }));
 assert.ok(visible>=0);
 await entries.nth(visible).locator('summary').click();
 await entries.nth(visible).getByText('编辑').click();
 await check('memo-editor-dialog');
 await page.goBack();await check('memo-originals-dialog');
 assert.equal(await originals.evaluate(e=>e.scrollTop),pos);
 await back();await page.click('#memo-edit-mode');await page.locator('.memo-entry').first().click();
 await check('memo-point-dialog');await back();await page.click('#memo-edit-mode');
 await go('chat');
 // Exercise the real button handlers without recording microphone input or sending audio.
 const record=page.locator(mobile?'#chat-native-record':'#chat-record');
 await page.evaluate(native=>{
  if(native){
   window.nativeVoiceCommand=action=>window.dispatchEvent(new CustomEvent('native-voice-result',{detail:action==='record'?{recording:true}:{cancelled:true}}));
  }else{
   window.microphone=async()=>({getTracks:()=>[]});
   window.MediaRecorder=class{
    static isTypeSupported(){return true;}
    start(){this.state='recording';}
    stop(){this.state='inactive';}
   };
  }
 },mobile);
 const idle=await record.boundingBox();
 if(mobile){
  await page.mouse.move(idle.x+idle.width/2,idle.y+idle.height/2);
  await page.mouse.down();
 }else await record.click();
 await page.waitForSelector('.chat-tools button.recording');
 await wait(1100);
 assert.match(await record.textContent(),/^0[1-9] s$/);
 for(const seconds of [9,10,100,120]){
  await record.evaluate((button,t)=>setVoiceLabel(button,t),seconds);
  assert.deepEqual(await record.boundingBox(),idle,platform+' voice button moved');
  assert.ok(await record.evaluate(b=>b.scrollWidth<=b.clientWidth&&getComputedStyle(b,'::before').maskImage.includes('chat-wave.svg')));
 }
 if(mobile){
  const cancel=await page.locator('#chat-hold-actions [data-action=cancel]').boundingBox();
  await page.mouse.move(cancel.x+cancel.width/2,cancel.y+cancel.height/2);
  await page.mouse.up();
 }else await page.evaluate(()=>releaseRecording());
 assert.equal(await record.textContent(),'录音');
 await page.click('#chat-history-open');await check('chat-history-dialog');await capture('history');
 assert.equal(await page.locator('#chat-history-dialog').evaluate(node=>node.offsetWidth),await page.evaluate(()=>innerWidth));
 if(platform==='android'){
  const panel=page.locator('#chat-history-panel'),heading=page.locator('.history-dialog-heading');
  const top=(await heading.boundingBox()).y;
  await page.mouse.move(160,380);
  for(let i=0;i<5;i++){await page.mouse.wheel(0,60);await wait(30);}
  await page.waitForSelector('.page-scrollbar.moving',{timeout:900});
  assert.equal(await page.locator('.page-scrollbar').count(),1);
  assert.ok(await panel.evaluate(node=>node.scrollTop>0&&node.parentElement.scrollTop===0&&window.scrollY===0));
  assert.equal((await heading.boundingBox()).y,top);
  assert.ok((await page.locator('.page-scrollbar').boundingBox()).x>=await panel.evaluate(node=>node.getBoundingClientRect().right));
  await capture('history-scroll');
  await back();await page.click('#chat-history-open');await check('chat-history-dialog');
  assert.equal(await panel.evaluate(node=>node.scrollTop),0);
 }
 assert.equal(await page.isVisible('#history-options'),false);
 await page.click('#history-toggle');await page.selectOption('#history-options select','text');
 await page.fill('#chat-history-form input[name=q]','晚');
 await page.click('.history-query .primary');await page.waitForSelector('#chat-history-results mark');
 assert.equal(await page.locator('#chat-history-results mark').count(),24);
 assert.equal(await page.isVisible('#history-options'),false);
 await page.click('#history-toggle');await page.click('#chat-history-reset');
 await page.waitForSelector('.chat-history-entry');assert.equal(await page.locator('#chat-history-results mark').count(),0);
 await back();await page.click('#chat-stickers');await check('stickers-dialog');await back();
 await go('agreements');await page.click('#agreement-add');await check('agreement-editor');await back();
 await go('calendar');
 const date=page.locator('#grid button.day').nth(10);
 const day=(await date.getAttribute('aria-label')).slice(0,10);
 await date.click();
 if(mobile){await check('day-dialog');await capture('day');}
 await page.click('#all-reminders');await check('reminders-dialog');await page.goBack();await wait(280);
 if(mobile)assert.equal(await page.isVisible('#day-dialog'),true);
 await page.click('#add-reminder');await check('reminder-dialog');await back();
 await page.click('#add-day');await check('editor');
 assert.equal(await page.inputValue('#memory-form [name=day]'),day);
 await capture('editor');await back();
 if(mobile){await check('day-dialog');await page.click('[data-close=day-dialog]');await wait(240);}
 assert.equal(await date.getAttribute('aria-pressed'),'true');
 await page.evaluate(()=>openMemoryReplies({id:1,title:'沿着海岸去散步'}));await check('memory-reply-dialog');await back();
 await go('timeline');await page.waitForSelector('.timeline-card');
 const checkNames=async(selector,count)=>{
  const sides=await page.locator(selector+' .perspective-name').evaluateAll(names=>names.map(name=>{
   const bubble=name.parentElement,box=bubble.getBoundingClientRect(),row=bubble.parentElement.getBoundingClientRect();
   const range=document.createRange();range.selectNodeContents(name);
   const text=range.getBoundingClientRect(),label=name.getBoundingClientRect();
   const style=getComputedStyle(bubble.parentElement);
   return [name.textContent,Math.abs(box.right-row.right+parseFloat(style.paddingRight))<2,Math.abs(text.right-label.right)<2,Math.abs(box.left-row.left-parseFloat(style.paddingLeft))<2,Math.abs(text.left-label.left)<2];
  }));
  assert.equal(sides.length,count);
  for(const [name,...edges] of sides)assert.deepEqual(edges,name==='alice'?[true,true,false,false]:[false,false,true,true],platform+' '+selector+' '+name);
 };
 const sameDay='.timeline-card[data-day="2025-06-01"]';
 await checkNames(sameDay,6);
 await page.locator(sameDay+' .memory-reply-open').first().click();await check('memory-reply-dialog');
 await checkNames('#memory-reply-list',2);await back();
 await page.locator('#memoir').evaluate(r=>r.scrollTop=0);await wait(300);
 assert.equal(await page.locator('.timeline-card summary').first().evaluate(e=>getComputedStyle(e).webkitTapHighlightColor),'rgba(0, 0, 0, 0)');
 const continuous=()=>page.waitForFunction(()=>new Set([...document.querySelectorAll('.timeline-card')].map(c=>c.dataset.day.slice(0,7))).size>1);
 await continuous();
 const resume=async()=>{
  if(mobile){
   assert.equal(await page.locator('#timeline-continuous').count(),0);
   await back();
  }else await page.click('#timeline-continuous');
  await continuous();
  assert.equal(await page.isVisible('#timeline-continuous'),false);
 };
 await page.locator('#memoir').evaluate(r=>r.scrollTop=110);
 await wait(250);
 await page.click('#timeline-directory');await page.locator('#timeline-months button').first().click();
 await page.waitForFunction(()=>document.querySelectorAll('.timeline-card').length===1);
 await page.click('#timeline-directory');
 await page.keyboard.press('Escape');await wait(250);
 assert.equal(await page.isVisible('#timeline-sheet'),false);
 assert.equal(await page.locator('.timeline-card').count(),1);
 await resume();
 assert.ok(Math.abs(await page.locator('#memoir').evaluate(r=>r.scrollTop)-110)<2);
 await page.locator('#memoir').evaluate(r=>r.scrollTop=0);await wait(300);
 {
  const slider=page.locator('#timeline-slider [role=slider]');
  const box=await slider.boundingBox();
  const travel=(await page.locator('#timeline-slider').boundingBox()).height-box.height;
  const touch=mobile?await page.context().newCDPSession(page):null;
  const point=fraction=>({x:box.x+box.width/2,y:box.y+15+travel*fraction});
  const move=fraction=>touch?touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(fraction)]}):page.mouse.move(point(fraction).x,point(fraction).y);
  const atMonth=async month=>{
   await page.waitForFunction(expected=>{
    const edge=document.querySelector('.memoir-heading').getBoundingClientRect().bottom;
    const first=[...document.querySelectorAll('.timeline-card')].find(card=>card.getBoundingClientRect().bottom>edge);
    return first?.dataset.day.startsWith(expected)&&[...document.querySelectorAll('.timeline-card')].every(c=>c.dataset.day.startsWith(expected));
   },month,{timeout:2200});
  };
  if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(0)]});
  else{await move(0);await page.mouse.down();}
  await wait(310);
  await move(1/3);await page.waitForSelector('#timeline-slider.dragging output');
  await atMonth('2025-07');
  await move(0);await atMonth('2025-06');
  // A late response for July must not displace the selected month after reversing direction.
  const endpoint=/\/api\/timeline\?ids=/;
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route(endpoint,async route=>{await gate;await route.continue();},{times:1});
  const request=page.waitForRequest(endpoint);
  await move(1);await request;
  await move(1/3);await atMonth('2025-07');
  const response=page.waitForResponse(endpoint);
  release();await (await response).finished();await wait(120);
  await atMonth('2025-07');
  await move(1);await atMonth('2026-07');
  assert.equal(await slider.getAttribute('aria-valuenow'),'3');
  if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  else await page.mouse.up();
  await wait(350);
  assert.equal(await page.isVisible('#timeline-slider output'),false);
  await atMonth('2026-07');
  assert.equal(await slider.getAttribute('aria-valuenow'),'3');
  if(touch){
   const swipe=async(distance,expected,reverse=false)=>{
    const rect=await page.locator('#memoir').boundingBox();
    const send=(type,dy)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:dy===undefined?[]:[{x:rect.x+rect.width/2,y:rect.y+rect.height*.6+dy}]});
    await send('touchStart',0);
    const steps=Math.ceil(Math.abs(distance)/20);
    for(let j=1;j<=steps;j++)await send('touchMove',distance*j/steps);
    if(reverse)await send('touchMove',distance/4);
    await send('touchEnd');await wait(360);await atMonth(expected);
   };
   await swipe(48,'2026-07');
   await swipe(-120,'2026-07');
   await swipe(120,'2026-07',true);
   await swipe(120,'2026-06');
   assert.ok(await page.locator('#memoir').evaluate(r=>r.scrollHeight-r.clientHeight-r.scrollTop<2));
   await swipe(-120,'2026-07');
   await page.click('#timeline-directory');await page.locator('#timeline-months button').nth(1).click();
   await atMonth('2026-06');
   assert.equal(await page.locator('.timeline-card').count(),20);
   await page.locator('#memoir').evaluate(r=>r.scrollTop=r.scrollHeight);
   await page.waitForFunction(()=>document.querySelectorAll('.timeline-card').length===25);
   await atMonth('2026-06');
   await page.locator('#memoir').evaluate(r=>r.scrollTop=0);await wait(300);
   assert.equal(await page.locator('#memoir').evaluate(r=>r.scrollTop),0);
   await page.locator('#memoir').evaluate(r=>r.scrollTop=24);
   await swipe(210,'2025-07');
   await swipe(-120,'2026-06');
   assert.equal(await page.locator('#memoir').evaluate(r=>r.scrollTop),0);
  }
  await resume();
  assert.equal(await page.evaluate(()=>window.backSubpage()),false);
 }
 console.log(platform,'navigation OK');
}
