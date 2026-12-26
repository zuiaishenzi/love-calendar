import {fail,hash} from './accounts.mjs';
export const themes={story:'岁岁同页',letter:'见字如面',gallery:'光影之间',journal:'拾光手记',night:'星河长明'};

export function catalogue(db,user){
 return db.prepare('SELECT substr(day,1,4) AS year,count(*) AS count FROM memories WHERE ledger_id=? GROUP BY year ORDER BY year DESC').all(user.ledger_id);
}
export function bookOptions(input,available){
 const {scope,theme,formats,paperSize='A5'}=input;
 const years=scope==='all'?available.map(y=>y.year):input.years;
 if(!['all','year'].includes(scope)||!Array.isArray(years)||!years.length||years.length>available.length||years.some(y=>!available.some(a=>a.year===y)))throw fail(400,'请选择有回忆的年份');
 if(!Array.isArray(formats)||!formats.length||formats.some(f=>!['html','pdf'].includes(f))||!['A4','A5'].includes(paperSize)||typeof theme!=='string'||!Object.hasOwn(themes,theme))throw fail(400,'请选择有效的主题、尺寸和格式');
 return {scope,theme,formats:[...new Set(formats)],years:[...new Set(years)].sort(),paperSize};
}
export function audioState(db,user,item){
 const saved=item.table==='memory_chat_messages';
 if(saved&&item.source_message!=null){
  const row=db.prepare(`SELECT m.retracted_at,v.hidden,(SELECT text FROM chat_transcriptions WHERE message_id=m.id ORDER BY user_id LIMIT 1) text
   FROM chat_messages m LEFT JOIN chat_transcription_visibility v ON m.id=v.message_id AND v.user_id=?
   WHERE m.id=? AND m.ledger_id=?`).get(user.id,item.source_message,user.ledger_id);
  if(!row||row.hidden||row.retracted_at)return {state:'hidden'};
  if(row.text)return {state:'cached',text:row.text};
 }
 const result=db.prepare('SELECT text FROM memoir_transcripts WHERE user_id=? AND '+(saved?'saved_message':'attachment')+'=?').get(user.id,item.id);
 if(result)return {state:'cached',text:result.text};
 if(item.size>5*1024*1024||item.duration>120)return {state:'over'};
 return {state:saved&&item.source_message==null?'legacy':'new'};
}
export function readMedia(db,item){
 // The three table names originate only in the server-side manifest.
 const row=db.prepare('SELECT data FROM '+item.table+' WHERE id=? AND memory_id=?').get(item.id,item.memory_id);
 if(!row)throw fail(409,'附件已变更，请重新导出');
 return row.data;
}
export function manifest(db,user,options,readonly){
 const ledger=user.ledger_id;
 const members=db.prepare('SELECT id,name FROM users WHERE ledger_id=? ORDER BY seat').all(ledger);
 const selected=new Set(options.years);
 const rows=db.prepare('SELECT id,day,title,updated FROM memories WHERE ledger_id=? ORDER BY day,id').all(ledger).filter(m=>selected.has(m.day.slice(0,4)));
 const views=db.prepare('SELECT author,body FROM perspectives WHERE memory_id=? ORDER BY rowid');
 const photos=db.prepare("SELECT id,memory_id,mime,length(data) size,'photos' AS 'table','image' kind FROM photos WHERE memory_id=? AND author=? ORDER BY rowid");
 const attachments=db.prepare("SELECT id,memory_id,mime,length(data) size,name,kind,'memory_attachments' AS 'table' FROM memory_attachments WHERE memory_id=? AND author=? ORDER BY rowid");
 const chats=db.prepare("SELECT id,memory_id,mime,length(data) size,sender_name AS name,created,text,duration,kind,source_message,'memory_chat_messages' AS 'table' FROM memory_chat_messages WHERE memory_id=? ORDER BY position");
 const replies=db.prepare('SELECT r.body,r.created,u.name FROM memory_replies r JOIN users u ON u.id=r.author WHERE r.memory_id=? ORDER BY r.id');
 const audio=[],counts={new:0,legacy:0,cached:0,over:0,hidden:0};
 let bytes=0,images=0,videos=0;
 function media(item){
  bytes+=item.size||0;
  if(item.kind==='image')images++;
  if(item.kind==='video')videos++;
  if(item.kind==='audio'){
   item.voice=audioState(db,user,item);
   counts[item.voice.state]++;audio.push(item);
  }
  return item;
 }
 for(const m of rows){
  m.views=views.all(m.id).map(v=>({...v,name:members.find(x=>x.id===v.author)?.name,
   photos:photos.all(m.id,v.author).map(media),attachments:attachments.all(m.id,v.author).map(media)
  })).filter(v=>v.body||v.photos.length||v.attachments.length);
  m.chats=chats.all(m.id).map(media);m.replies=replies.all(m.id);
 }
 const volumes=options.scope==='all'?[rows]:Object.values(Object.groupBy(rows,r=>r.day.slice(0,4)));
 if(!rows.length||options.scope==='year'&&volumes.length!==options.years.length)throw fail(409,'回忆已变更，请重新选择');
 const version=hash(JSON.stringify([ledger,user.id,members,options,readonly,rows]));
 const sample=rows[0];
 const summary={version,volumes:volumes.length,files:volumes.length*options.formats.length,counts,readonly,
  memories:rows.length,images,videos,bytes,authors:members.map(m=>m.name),range:range(rows),
  sample:{day:sample.day,title:sample.title,views:sample.views.map(v=>({name:v.name,body:v.body.slice(0,220),photo:v.photos[0]?.id,attachments:v.attachments.length})),messages:sample.chats.length}};
 return {members,volumes,audio,summary,options};
}
export function range(rows){
 const first=rows[0].day.slice(0,4),last=rows.at(-1).day.slice(0,4);
 return first===last?first:first+' — '+last;
}
