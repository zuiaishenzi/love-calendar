// Keep encrypted SQLite scans and base64 encoding off the HTTP event loop.
// The worker has a read-only connection and never receives cookies or ZIP passwords.
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {join} from 'node:path';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {openEncryptedDatabase} from './encrypted-db.mjs';
import {manifest} from './memoir-content.mjs';
import {renderBook} from './memoir-render.mjs';
import {fail} from './accounts.mjs';

if(!isMainThread&&workerData?.memoirReader){
 const running=new Map();
 parentPort.on('message',async ({id,op,args})=>{
  if(op==='cancel'){running.get(id)?.abort();return;}
  const control=new AbortController();
  running.set(id,control);
  let db;
  try{
   db=openEncryptedDatabase(workerData.file,{readonly:true});
   let value;
   if(op==='html'){
    const {members,options,rows,path}=args;
    const book=renderBook(db,{members,options},rows,null,()=>control.signal.throwIfAborted());
    await pipeline(book,createWriteStream(path,{mode:0o600}),{signal:control.signal});
   }else{
    const plan=db.transaction(()=>manifest(db,args.user,args.options,args.readonly))();
    value=op==='preview'?plan.summary:plan;
   }
   db.close();db=null;
   parentPort.postMessage({id,value});
  }catch(e){
   parentPort.postMessage({id,error:e.status?e.message:'无法读取纪念册内容',status:e.status||500});
  }finally{db?.close();running.delete(id);}
 });
}
export function createReader(dataDir){
 let worker,sequence=0,idle;
 const pending=new Map();
 function finish(id,value,err){
  const request=pending.get(id);if(!request)return;
  pending.delete(id);request.release();
  if(err)request.reject(err);else request.resolve(value);
  if(!pending.size&&worker){
   worker.unref();
   idle=setTimeout(close,15000);idle.unref();
  }
 }
 function close(){
  clearTimeout(idle);
  const current=worker;worker=null;
  for(const id of pending.keys())finish(id,null,fail(503,'导出服务已停止'));
  current?.terminate();
 }
 function read(op,args,signal){
  signal?.throwIfAborted();
  if(pending.size>=16)throw fail(429,'正在读取其他纪念册，请稍后重试');
  clearTimeout(idle);
  if(!worker){
   const current=worker=new Worker(new URL(import.meta.url),{workerData:{memoirReader:true,file:join(dataDir,'calendar.sqlite')}});
   current.on('message',({id,value,status,error})=>finish(id,value,error&&fail(status,error)));
   const stop=()=>{if(worker===current)close();};
   current.on('error',stop);current.on('exit',stop);
  }
  worker.ref();
  const id=++sequence;
  const abort=()=>worker?.postMessage({id,op:'cancel'});
  signal?.addEventListener('abort',abort,{once:true});
  return new Promise((resolve,reject)=>{
   pending.set(id,{resolve,reject,release:()=>signal?.removeEventListener('abort',abort)});
   try{worker.postMessage({id,op,args});}catch(e){finish(id,null,e);}
  });
 }
 return {read,close};
}
