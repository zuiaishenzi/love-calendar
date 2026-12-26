import {readFileSync,createWriteStream,createReadStream} from 'node:fs';
import {rm} from 'node:fs/promises';
import {Readable,Writable} from 'node:stream';
import {pipeline,finished} from 'node:stream/promises';
import {setTimeout as wait,setImmediate as yieldTurn} from 'node:timers/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {audioState,readMedia,range} from './memoir-content.mjs';
import {shelf,renderBook} from './memoir-render.mjs';
import {fail} from './accounts.mjs';

async function openBrowser(){
 const {chromium}=await import('playwright-core');
 const executablePath=process.env.MEMOIR_CHROMIUM_PATH;
 try{return await chromium.launch(executablePath?{executablePath}:process.platform==='win32'?{channel:'msedge'}:{});}
 catch{throw fail(503,'无法启动纪念册排版服务，请检查 Chromium 配置');}
}
// Batch short markup fragments while letting calendar requests run between chunks.
async function* chunks(parts){
 let buffer='';
 for(const part of parts){
  buffer+=part;
  if(buffer.length>=65536){
   yield buffer;buffer='';
   await yieldTurn();
  }
 }
 if(buffer)yield buffer;
}
async function pdfFile(browser,db,plan,rows,path,check){
 const images=[];
 const html=(await Array.fromAsync(chunks(renderBook(db,plan,rows,images,check)))).join('');
 const page=await browser.newPage({javaScriptEnabled:false});
 let imageError=false;
 // Serialize image reads and conversions to bound simultaneous full-size buffers.
 let processing=Promise.resolve();
 try{
  async function serveImage(route){
   const url=route.request().url(),match=/^https:\/\/book\.invalid\/(\d+)$/.exec(url);
   if(!match)return route.abort();
   try{
    check();
    const item=images[Number(match[1])-1];
    const body=await sharp(readMedia(db,item)).rotate().resize(1800,2100,{fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:88}).toBuffer();
    await route.fulfill({contentType:'image/jpeg',body});
   }catch{imageError=true;await route.abort().catch(()=>{});}
  }
  await page.route('**/*',route=>{
   processing=processing.then(()=>serveImage(route)).catch(()=>{imageError=true;});
   return processing;
  });
  await page.emulateMedia({media:'print'});
  await page.setContent(html,{timeout:120000});
  if(imageError||await page.evaluate(()=>Array.from(document.images).some(i=>!i.naturalWidth)))throw fail(422,'照片未能完整排版，请检查图片后重试');
  check();
  await page.pdf({path,preferCSSPageSize:true,printBackground:true,outline:true,displayHeaderFooter:true,headerTemplate:'<span></span>',footerTemplate:'<div style="width:100%;text-align:center;font:9px serif;color:#807674"><span class="pageNumber"></span></div>'});
 }finally{await page.close().catch(()=>{});}
}
async function decode(page,bytes){
 // Reuse the client codec inside an isolated, offline page.
 const wav=await page.evaluate(async data=>{
  const input=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
  const result=new Uint8Array(await (await speechAudio(new Blob([input]))).arrayBuffer());
  const parts=[];
  for(let i=0;i<result.length;i+=24576)parts.push(btoa(String.fromCharCode(...result.subarray(i,i+24576))));
  return parts.join('');
 },bytes.toString('base64'));
 return Buffer.from(wav,'base64');
}
async function recognize(recognizer,data,signal){
 if(recognizer.short&&data.length<=60*32000+44)return recognizer.short(data);
 const task=await recognizer.create(data);
 for(let i=0;i<60;i++){
  await wait(2000,null,{signal});
  const result=await recognizer.status(task);
  if(result.status==='done')return result;
 }
 throw Error('timeout');
}
async function transcribe(ctx,browser){
 const {job,plan,check,user,db,recognizer,consent}=ctx;
 const todo=plan.audio.filter(a=>a.voice.state==='new'||(a.voice.state==='legacy'&&consent.legacy));
 const status=job.status;
 status.skipped=plan.audio.filter(a=>!a.voice.text).length;
 if(!consent.transcribe||plan.summary.readonly||!todo.length)return;
 Object.assign(status,{phase:'speech',total:todo.length,current:0});
 const page=await browser.newPage({offline:true});
 try{
  await page.addScriptTag({content:readFileSync(new URL('./public/speech-codec.js',import.meta.url),'utf8')});
  for(const item of todo){
   if(!check(true))break;
   try{
    const original=item.voice.state;
    const data=await decode(page,readMedia(db,item));
    if(!check(true)||audioState(db,user,item).state!==original)continue;
    const result=await recognize(recognizer,data,job.abort.signal);
    if(!check(true)||!result.text||audioState(db,user,item).state!==original)continue;
    const saved=item.table==='memory_chat_messages';
    db.prepare('INSERT OR IGNORE INTO memoir_transcripts(user_id,attachment,saved_message,text) VALUES(?,?,?,?)').run(user.id,saved?null:item.id,saved?item.id:null,result.text);
    item.voice={state:'cached',text:result.text};
    status.skipped--;
   }catch{check();}finally{status.current++;}
  }
 }finally{await page.close().catch(()=>{});}
}
export async function makeEdition(ctx){
 const {job,plan,db,check,dir,password}=ctx,{options}=plan;
 const {status,abort:{signal}}=job;
 const books=plan.volumes.map(rows=>{
  const year=range(rows),name='岁岁同页 · '+year;
  return {rows,files:options.formats.map(format=>({format,path:(options.scope==='all'?'':year+'年/')+name+'.'+format}))};
 });
 const many=plan.summary.files>1;
 const packed=many||!!password;
 let browser,writer,zip,completion;
 const cancel=()=>{browser?.close().catch(()=>{});writer?.destroy();};
 signal.addEventListener('abort',cancel,{once:true});
 try{
  if(options.formats.includes('pdf')){
   check();browser=await openBrowser();check();
   await transcribe(ctx,browser);
  }
  if(packed){
   const {ZipWriter}=await import('@zip.js/zip.js');
   writer=createWriteStream(join(dir,'book.zip'),{mode:0o600});
   completion=finished(writer);completion.catch(()=>{});
   zip=new ZipWriter(Writable.toWeb(writer),{useWebWorkers:false,level:0,...(password?{password,encryptionStrength:3}:{})});
  }
  Object.assign(status,{current:0,total:plan.summary.files});
  for(const book of books){
   for(const file of book.files){
    check();status.phase=file.format;
    const path=join(dir,'book.'+file.format);
    if(file.format==='html'&&ctx.reader)await ctx.reader.read('html',{members:plan.members,options,rows:book.rows,path},signal);
    else if(file.format==='html')await pipeline(Readable.from(chunks(renderBook(db,plan,book.rows,null,check))),createWriteStream(path,{mode:0o600}),{signal});
    else await pdfFile(browser,db,plan,book.rows,path,check);
    check();
    if(zip){
     status.phase='pack';
     await zip.add(file.path,Readable.toWeb(createReadStream(path)),{signal});
     await rm(path,{force:true});
    }
    status.current++;
   }
  }
  if(zip){
   if(many){
    const {TextReader}=await import('@zip.js/zip.js');
    await zip.add('打开书架.html',new TextReader(shelf(plan,books)),{signal});
   }
   await zip.close();await completion;
  }
  check();
  return packed?'zip':options.formats[0];
 }finally{
  signal.removeEventListener('abort',cancel);
  writer?.destroy();
  await browser?.close().catch(()=>{});
 }
}
