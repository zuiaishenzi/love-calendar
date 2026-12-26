// Local only. Run with a system browser and a disposable database.
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {strict as assert} from 'node:assert';
import {chromium} from 'playwright-core';
import sharp from 'sharp';
import {createApplication} from '../server.mjs';
import {themes,manifest} from '../memoir-content.mjs';
import {makeEdition} from '../memoir-output.mjs';
import {ZipReader,Uint8ArrayReader,Uint8ArrayWriter} from '@zip.js/zip.js';
import {writeFile,rename} from 'node:fs/promises';

const dir=mkdtempSync(join(tmpdir(),'memoir-qa-'));
const out=mkdtempSync(fileURLToPath(new URL('../../love-app/memoir-validation-',import.meta.url)));
console.log(out);
Object.assign(process.env,{USER1_NAME:'小满',USER2_NAME:'清和',USER1_PASSWORD:'mock-password',USER2_PASSWORD:'mock-password'});
const {db,server}=createApplication({dataDir:dir});
const user={id:1,ledger_id:1};
let calls=0;
const recognizer={async short(data){assert.equal(data.toString('ascii',0,4),'RIFF');calls++;return {status:'done',text:'和你一起听海。'};}};
const browser=await chromium.launch(process.env.MEMOIR_CHROMIUM_PATH?{executablePath:process.env.MEMOIR_CHROMIUM_PATH}:{channel:'msedge'});
try{
 const photo=await sharp({create:{width:640,height:350,channels:3,background:'#b1c7d3'}}).png().toBuffer();
 const wav=Buffer.alloc(32044);
 wav.write('RIFF');wav.writeUInt32LE(32036,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(32000,40);
 for(let i=0;i<6;i++){
  const day=i<4?'2025-06-1'+i:'2026-01-1'+i;
  const id=db.prepare("INSERT INTO memories(day,title,body,author,updated,ledger_id) VALUES(?,?,'',1,1,1)").run(day,i?'沿着海岸线散步':'第一次一起去看海').lastInsertRowid;
  for(const a of (i%2?[1]:[1,2]))db.prepare('INSERT INTO perspectives(memory_id,author,body,updated) VALUES(?,?,?,1)').run(id,a,(a===1?'海风吹过，潮水漫过脚背。我们一起走到了灯塔下。':'你说，我们以后还要再来这里。').repeat(i===4?38:1));
  if(!i){
   for(const data of [photo,await sharp(photo).rotate(90).png().toBuffer()])db.prepare("INSERT INTO photos(id,memory_id,mime,data,author) VALUES(?,?,'image/png',?,1)").run(randomBytes(18).toString('hex'),id,data);
   db.prepare("INSERT INTO memory_attachments VALUES('movie',?,2,'海边.mp4','video','video/mp4',?)").run(id,Buffer.from('video-stub'));
   for(let k=0;k<12;k++)db.prepare("INSERT INTO memory_attachments VALUES(?,?,1,'录音.wav','audio','audio/wav',?)").run('audio'+k,id,wav);
   for(let k=0;k<2;k++)db.prepare("INSERT INTO memory_chat_messages(id,memory_id,position,sender,sender_name,kind,text,data,mime,created) VALUES(?,?,?,1,'小满','audio','',?,'audio/wav',1)").run('saved'+k,id,k,wav);
  }
 }
 for(const theme of Object.keys(themes)){
  for(const paperSize of ['A5','A4']){
   const plan=await manifest(db,user,{years:['2025','2026'],formats:paperSize==='A5'?['html','pdf']:['pdf'],theme,scope:'all',paperSize},false);
   const job={abort:new AbortController(),status:{}};
   const type=await makeEdition({job,dir:out,plan,user,db,check:()=>true,consent:{transcribe:true,legacy:theme!=='story'},recognizer});
   const name=join(out,theme+paperSize);
   if(type==='zip'){
    const reader=new ZipReader(new Uint8ArrayReader(readFileSync(join(out,'book.zip'))),{useWebWorkers:false});
    for(const entry of await reader.getEntries()){
     const dest=name+(entry.filename==='打开书架.html'?'-shelf.html':entry.filename.endsWith('.html')?'.html':'.pdf');
     await writeFile(dest,await entry.getData(new Uint8ArrayWriter()));
    }
    await reader.close();
    const page=await browser.newPage({viewport:{width:390,height:844},offline:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(name+'.html').href);
    await page.locator('.spread img').first().click({timeout:3000});
    await page.waitForSelector('#photo-viewer[open]',{timeout:3000});
    await page.mouse.click(24,40);
    assert.equal(await page.locator('.cover img').count(),0);
    if(theme==='gallery')assert.ok(await page.locator('.contents img').count());
    assert.deepEqual(errors,[]);await page.close();
   }else await rename(join(out,'book.pdf'),name+'.pdf');
   console.log(theme,paperSize,calls,job.status);
   assert.equal(calls,theme==='story'?12:14);
  }
 }
 if(process.argv.includes('--matrix')){
  const cases=[['all',['2025','2026']],['year',['2026']],['year',['2025','2026']]];
  let tested=0;
  for(const [scope,years] of cases)for(const [formats,paperSize] of [
   [['html'],'A5'],[['pdf'],'A5'],[['pdf'],'A4'],[['html','pdf'],'A5'],[['html','pdf'],'A4']
  ])for(const password of ['','qa-password']){
   const plan=await manifest(db,user,{scope,years,formats,paperSize,theme:'story'},false);
   const job={abort:new AbortController(),status:{}};
   const type=await makeEdition({job,dir:out,plan,user,db,check:()=>true,consent:{},recognizer,password});
   const count=(scope==='all'?1:years.length)*formats.length;
   assert.equal(type,password||count>1?'zip':formats[0]);
   if(type==='zip'){
    const reader=new ZipReader(new Uint8ArrayReader(readFileSync(join(out,'book.zip'))),{useWebWorkers:false});
    const entries=await reader.getEntries();
    assert.equal(entries.length,count+(count>1?1:0));
    for(const e of entries){
     assert.equal(!!e.encrypted,!!password);
     const data=Buffer.from(await e.getData(new Uint8ArrayWriter(),{password}));
     if(e.filename.endsWith('.pdf'))assert.equal(data.subarray(0,4).toString(),'%PDF');
     else if(e.filename==='打开书架.html'){
      for(const f of entries.filter(f=>f!==e))assert.ok(data.toString().includes('href="'+f.filename+'"'));
     }else assert.ok(data.toString().includes('岁岁同页'));
    }
    await reader.close();
   }
   console.log('Matrix',++tested,scope,years.length,formats,paperSize,!!password);
  }
  assert.equal(tested,30);
 }
}finally{await browser.close();server.close();db.close();rmSync(dir,{force:true,recursive:true});}
