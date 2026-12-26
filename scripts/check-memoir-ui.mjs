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
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;process.env.APP_ORIGIN=origin;
 for(const [platform,width,height] of [['android',360,740],['harmony',390,844],['web',1280,880]]){
  const mobile=platform!=='web';
  const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,userAgent:'Mozilla/5.0 '+(platform==='harmony'?'OurDaysHarmony/10922 ':'')+(mobile?'OurDaysAndroid/10911':'')});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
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
  await local.waitForSelector('.entry');assert.match(await local.locator('.heading time').innerText(),/^2025/);
  await local.close();
  assert.deepEqual(errors,[]);console.log(platform,'OK',download.suggestedFilename());await page.close();
 }
}finally{await browser.close();server.closeAllConnections();server.close();db.close();rmSync(dir,{recursive:true,force:true});}
