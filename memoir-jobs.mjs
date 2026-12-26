import {randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdtemp,rm,stat,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {hash,fail} from './accounts.mjs';
import {createReader} from './memoir-reader.mjs';
import {bookOptions,catalogue} from './memoir-content.mjs';
import {makeEdition} from './memoir-output.mjs';

const keep=30*60*1000;
const types={pdf:'application/pdf',html:'text/html; charset=utf-8',zip:'application/zip'};
const remove=dir=>dir&&rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
export function memoirJobs({db,dataDir,accounts,lifecycle,recognizer}){
 const reader=createReader(dataDir);
 const jobs=new Map(),root=tmpdir(),prefix='ourdays-book-'+hash(resolve(dataDir)).slice(0,16)+'-';
 // Only reclaim expired folders from this installation, including after a restart.
 const started=Date.now();
 readdir(root,{withFileTypes:true}).then(async entries=>{
  for(const e of entries)if(e.isDirectory()&&e.name.startsWith(prefix)&&/^[a-zA-Z0-9]{6}$/.test(e.name.slice(prefix.length))){
   const path=join(root,e.name);
   const info=await stat(path).catch(()=>null);
   if(!info||info.mtimeMs>=started)continue;
   const delay=info.mtimeMs+keep-Date.now();
   if(delay<=0)await remove(path);
   else setTimeout(()=>remove(path),delay).unref();
  }
 }).catch(()=>{});
 let tail=Promise.resolve();
 function dispose(j){
  jobs.delete(j.status.id);j.abort.abort();
  if(!j.readers&&!j.running)remove(j.dir);
 }
 const validSession=db.prepare(`SELECT 1 FROM sessions s JOIN users u ON s.user_id=u.id JOIN ledgers l ON u.ledger_id=l.id
  WHERE s.token=? AND u.id=? AND l.id=? AND s.expires>? AND (l.delete_at IS NULL OR (l.delete_at>? AND l.delete_kind!='account'))`);
 function active(j){
  const now=Date.now();
  return !!validSession.get(j.session,j.owner,j.ledger,now,now);
 }
 function sweep(){
  for(const j of jobs.values())if(j.expires<Date.now()||!active(j))dispose(j);
 }
 const timer=setInterval(sweep,30000);timer.unref();
 function generate(job,user,options,version,consent,password){
  const check=(write=false)=>{
   job.abort.signal.throwIfAborted();
   if(!write&&Date.now()<job.checkedUntil)return true;
   if(!active(job))throw fail(403,'访问权限已变更');
   job.checkedUntil=Date.now()+500;
   return !write||!lifecycle.status(user.ledger_id)?.readonly;
  };
  return async()=>{
   if(job.abort.signal.aborted)return;
   job.running=true;
   try{
    check();
    const plan=await reader.read('plan',{user,options,readonly:lifecycle.status(user.ledger_id).readonly},job.abort.signal);
    check(true);
    if(plan.summary.version!==version)throw fail(409,'内容已变化，请重新预览');
    job.dir=await mkdtemp(join(root,prefix));
    const ext=await makeEdition({reader,job,dir:job.dir,db,plan,check,user,recognizer,consent,password});
    check(true);
    const path=join(job.dir,'book.'+ext);
    job.size=(await stat(path)).size;
    job.file=path;job.ext=ext;
    job.name='岁岁同页 · '+plan.summary.range+'.'+ext;
    Object.assign(job.status,{phase:'done',name:job.name,size:job.size});
   }catch(err){
    job.status.phase='failed';job.status.error=err.status?err.message:'生成失败，请检查服务器排版环境和剩余空间';
   }finally{
    job.running=false;job.expires=Date.now()+keep;
    if(job.abort.signal.aborted||!job.file)await remove(job.dir);
   }
  };
 }
 async function route(req,res,url,user,input,send){
  const path=url.pathname.slice('/api/memoir/exports'.length);
  if(req.method==='GET'&&path==='/years')return send(200,catalogue(db,user));
  if(req.method==='POST'&&(path===''||path==='/preview')){
   if(!input||typeof input!=='object'||accounts.authenticate(req)?.id!==user.id)throw fail(400,'请求无效');
   if(path===''&&typeof input.token==='string'&&input.token){
    const same=[...jobs.values()].find(j=>j.owner===user.id&&j.ledger===user.ledger_id&&j.token===input.token&&j.expires>Date.now()&&active(j));
    if(same)return send(202,same.status);
   }
   const options=bookOptions(input,catalogue(db,user));
   const summary=await reader.read('preview',{user:{id:user.id,ledger_id:user.ledger_id},options,readonly:lifecycle.status(user.ledger_id).readonly});
   if(accounts.authenticate(req)?.id!==user.id)throw fail(401,'请重新登录');
   if(path)return send(200,summary);
   if(input.version!==summary.version)throw fail(409,'内容已变化，请重新预览');
   const password=input.password??'';
   if(typeof password!=='string'||password.length>128||password&&password.length<8)throw fail(400,'解压密码需为 8 至 128 个字符');
   sweep();
   const existing=[...jobs.values()].find(j=>j.owner===user.id&&j.ledger===user.ledger_id&&!['done','failed'].includes(j.status.phase));
   if(existing){
    throw fail(409,'已有纪念册正在生成，请稍后再试');
   }
   if(jobs.size>=50)throw fail(429,'导出任务较多，请稍后再试');
   const id=randomUUID(),status={id,phase:'queue',current:0,total:summary.files};
   const job={status,owner:user.id,ledger:user.ledger_id,token:input.token,session:hash(req.headers.cookie.match(/(?:^|;\s*)session=([a-f0-9]{64})(?:;|$)/)[1]),checkedUntil:0,abort:new AbortController(),expires:Infinity,readers:0};
   jobs.set(id,job);
   const consent={transcribe:input.transcribe===true,legacy:input.legacy===true};
   tail=tail.then(generate(job,{id:user.id,ledger_id:user.ledger_id},options,summary.version,consent,password));
   return send(202,status);
  }
  const match=path.match(/^\/([0-9a-f-]+)(\/file)?$/),j=match&&jobs.get(match[1]);
  if(!j||j.owner!==user.id||j.ledger!==user.ledger_id||j.expires<Date.now()||!active(j))throw fail(404,'导出任务不存在或已过期');
  if(!match[2]){
   if(req.method==='DELETE'){dispose(j);return send(200,{cancelled:true});}
   if(req.method==='GET')return send(200,j.status);
  }else if(req.method==='GET'){
   if(j.status.phase!=='done')throw fail(409,'纪念册尚未生成');
   res.writeHead(200,{'Content-Type':types[j.ext],'Content-Length':j.size,'Content-Disposition':"attachment; filename=our-story."+j.ext+"; filename*=UTF-8''"+encodeURIComponent(j.name)});
   const stream=createReadStream(j.file);j.readers++;
   res.on('close',()=>stream.destroy());
   stream.on('error',()=>res.destroy());
   stream.on('close',()=>{j.readers--;if(j.readers===0&&j.abort.signal.aborted)remove(j.dir);});
   stream.pipe(res);return;
  }
  throw fail(404,'接口不存在');
 }
 return {route,sweep,close(){clearInterval(timer);reader.close();for(const j of jobs.values())dispose(j);}};
}
