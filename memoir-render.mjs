import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {range,readMedia} from './memoir-content.mjs';
const asset=file=>readFileSync(new URL('./public/'+file,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const style=asset('memoir-book.css');
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const timestamp=time=>new Date(time).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const viewer=`(()=>{
const $=selector=>document.querySelector(selector);
`+asset('photo-viewer.js')+`
for(const photo of document.querySelectorAll('.spread img[data-month]')){
 const link=$('.contents a[href="#m'+photo.dataset.month+'"]');
 if(link)link.prepend(photo.cloneNode(false));
}
document.addEventListener('click',e=>{
 if(e.target.matches('.spread img')){
  const dialog=$('#photo-viewer');
  $('#photo-viewer-image').src=e.target.src;
  dialog.showModal();resetPhotoView();history.pushState({photo:true},'');
 }
});
window.addEventListener('popstate',()=>$('#photo-viewer').close());
$('#photo-viewer').addEventListener('close',()=>{
 $('#photo-viewer-image').removeAttribute('src');
 if(history.state?.photo)history.back();
});
})();`;
const digest=createHash('sha256').update(viewer).digest('base64');
const extra=`
body{margin:0}#photo-viewer{inset:0;margin:0;width:100vw;height:100dvh;max-width:100vw;max-height:100dvh;background:black;border:0;padding:0;overflow:hidden}
#photo-viewer-stage{display:flex;align-items:center;justify-content:center;width:100%;height:100%;background:#000;border:0;padding:0;touch-action:none;overflow:hidden;cursor:zoom-out}
#photo-viewer-image{flex:none;max-width:100%;max-height:100%;pointer-events:none}
.shelf{max-width:1050px;margin:auto;padding:8vh 5%}.shelf>h1{font-size:2em;letter-spacing:.2em;margin-bottom:1em}
.shelves{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(245px,100%),1fr));gap:2em}
.shelves section{max-width:390px}.shelves .cover{display:flex;min-height:0;aspect-ratio:5/7;box-shadow:0 8px 25px #0002;border:1px solid var(--rule);font-size:13px;gap:1em;color:var(--ink)}
.shelves .cover h1{font-size:2em}.shelves .cover .year{font-size:1.3em}.shelves .links{display:flex;gap:1.3em;padding-top:.7em;justify-content:center}`;
function head(title,options,pdf=false){
 const large=options.paperSize==='A4';
 const policy="default-src 'none';img-src data:"+(pdf?' https://book.invalid':'')+";media-src data:;style-src 'unsafe-inline';base-uri 'none';form-action 'none';script-src 'sha256-"+digest+"'";
 return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escape(title)}</title><style>${style}${extra}
 @page{size:${options.paperSize} portrait;margin:${large?'20mm 19mm 21mm':'16mm 14mm 18mm'}}
 :root{--cover-height:${large?253:173}mm;--photo-height:${large?130:88}mm}
 </style></head><body class="edition ${options.theme}">`;
}
function cover(plan,rows,link){
 const tag=link?'a':'header',period=range(rows);
 return `<${tag} class="cover"${link?' href="'+escape(link)+'"':''}><div class="year">${period}</div><h1>岁岁同页</h1><div class="signature">${plan.members.map(m=>escape(m.name)).join(' · ')}</div><div class="folio">${plan.options.scope==='all'?'回忆合册':'年度纪念册'}　/　${rows.length} 段回忆</div></${tag}>`;
}
export function shelf(plan,books){
 return head('岁岁同页 · 本地书架',plan.options)+`<main class="shelf"><h1>岁岁同页</h1><div class="shelves">${books.map(({rows,files})=>`<section>${cover(plan,rows,files[0].path)}<div class="links">${files.map(f=>`<a href="${escape(f.path)}">${f.format==='html'?'阅读电子版':'阅读 PDF'}</a>`).join('')}</div></section>`).join('')}</div></main></body></html>`;
}
const monthLabel=month=>month.slice(0,4)+' 年 '+Number(month.slice(5))+' 月';
export function* renderBook(db,plan,rows,images,check){
 const pdf=!!images,months=[...new Set(rows.map(r=>r.day.slice(0,7)))];
 const thumbnails=new Map(),labels=new Map(),urls=new Map();
 if(plan.options.theme==='gallery'){
  for(const row of rows){
   const month=row.day.slice(0,7);
   if(thumbnails.has(month))continue;
   const photo=row.views.find(v=>v.photos.length)?.photos[0]||row.chats.find(m=>m.kind==='image');
   if(photo){thumbnails.set(month,photo);labels.set(photo,month);}
  }
 }
 function* source(item){
  check();
  if(pdf){
   if(!urls.has(item))urls.set(item,'https://book.invalid/'+images.push(item));
   yield urls.get(item);return;
  }
  const data=readMedia(db,item);
  yield 'data:'+escape(item.mime)+';base64,';
  const step=3*32768;
  for(let i=0;i<data.length;i+=step)yield data.subarray(i,i+step).toString('base64');
 }
 function* pictures(items){
  if(!items.length)return;
  yield '<div class="photos">';
  for(let i=0;i<items.length;i+=2){
   yield '<div class="spread">';
   for(const item of items.slice(i,i+2)){
    const marker=!pdf&&labels.has(item)?'data-month="'+escape(labels.get(item))+'" ':'';
    yield '<img alt="回忆照片" '+marker+(pdf?'':'loading="lazy" ')+'src="';
    yield* source(item);yield '">';
   }
   yield '</div>';
  }
  yield '</div>';
 }
 function* recording(item,index){
  const video=item.kind==='video',tag=video?'video':'audio';
  const label=video?'影像纪念':'声音纪念';
  yield `<div class="recording"><strong>${label} · ${index}${item.duration?'　'+Math.ceil(item.duration)+' 秒':''}</strong>`;
  if(item.name)yield '<div class="caption">'+escape(item.name)+'</div>';
  if(!pdf){
   yield '<'+tag+' controls preload="none" src="';yield* source(item);yield '"></'+tag+'>';
  }else{
   if(item.voice?.text)yield '<div class="caption">语音转写</div><p>'+escape(item.voice.text)+'</p>';
   if(plan.options.formats.includes('html'))yield '<div class="caption">可在同册电子版中播放</div>';
  }
  yield '</div>';
 }
 yield head('岁岁同页 · '+range(rows),plan.options,pdf)+cover(plan,rows);
 yield '<main class="inner"><nav class="contents" id="contents"><strong>时光目录</strong>';
 for(const m of months){
  yield `<a href="#m${escape(m)}">`;
  if(pdf&&thumbnails.has(m)){
   yield '<img alt="" src="';yield* source(thumbnails.get(m));yield '">';
  }
  yield escape(monthLabel(m))+'</a>';
 }
 yield '</nav>';
 let previous='';
 for(const row of rows){
  check();
  const month=row.day.slice(0,7);
  if(month!==previous){
   yield `<h2 id="m${escape(month)}" class="chapter${previous&&previous.slice(0,4)!==month.slice(0,4)?' new-year':''}">${escape(monthLabel(month))}</h2>`;
   previous=month;
  }
  const short=!row.chats.length&&!row.replies.length&&row.views.every(v=>!v.photos.length&&!v.attachments.length&&v.body.length<100);
  yield `<article class="entry${short?' short':''}"><header class="heading"><time>${escape(row.day)}</time><h3>${escape(row.title)}</h3></header><div class="${row.views.length>1?'pair':'single'}">`;
  let count=0;
  for(const v of row.views){
   yield '<section class="voice"><span class="byline">'+escape(v.name)+'</span>';
   if(plan.options.theme==='gallery')yield* pictures(v.photos);
   if(v.body)yield '<p>'+escape(v.body)+'</p>';
   if(plan.options.theme!=='gallery')yield* pictures(v.photos);
   for(const item of v.attachments)yield* recording(item,++count);
   yield '</section>';
  }
  yield '</div>';
  for(const [title,list] of [['收藏的对话',row.chats],['写给彼此的回应',row.replies]]){
   if(!list.length)continue;
   yield '<section class="conversation"><h4>'+title+'</h4>';
   for(const m of list){
    yield '<div class="message"><span class="byline">'+escape(m.name)+' · '+escape(timestamp(m.created))+'</span>';
    if(m.kind==='image')yield* pictures([m]);
    else if(m.kind==='audio')yield* recording(m,++count);
    else yield '<p>'+escape(m.body??m.text)+'</p>';
    yield '</div>';
   }
   yield '</section>';
  }
  yield '</article>';
  if(!pdf)yield '<a class="top" href="#contents">返回目录 ↑</a>';
 }
 yield '<div class="end">岁岁有你，岁岁同页。</div></main>';
 if(!pdf)yield '<dialog id="photo-viewer"><button id="photo-viewer-stage" aria-label="关闭照片"><img id="photo-viewer-image" alt=""></button></dialog><script>'+viewer+'</script>';
 yield '</body></html>';
}
