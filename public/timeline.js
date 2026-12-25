const memoirReader=(()=>{
 const app=$('#app'),reader=$('#memoir'),list=$('#timeline-list'),heading=reader.querySelector('.memoir-heading');
 const sheet=$('#timeline-sheet'),directory=$('#timeline-directory'),form=$('#timeline-search'),input=form.querySelector('input');
 const slider=$('#timeline-slider'),range=slider.querySelector('input'),feedback=$('#timeline-feedback'),retry=$('#timeline-retry');
 const before=$('#timeline-before'),next=$('#timeline-next'),batch=20;
 let index=[],months=[],start=0,end=0,query='',busy=false,last=0,dragStart=null,hideTimer,saveTimer;
 const key=()=>'ourdays.memoir.'+currentUser.id;
 const valid=v=>v===timelineVersion&&view==='timeline';
 const monthLabel=month=>month.slice(0,4)+'年'+Number(month.slice(5))+'月';
 function readingTop(){
  return reader.getBoundingClientRect().top+(app.classList.contains('memoir-reading')?0:heading.offsetHeight);
 }
 function position(){
  const top=readingTop();
  for(const card of list.querySelectorAll('[data-memory]')){
   const rect=card.getBoundingClientRect();
   if(rect.bottom>top)return {id:Number(card.dataset.memory),offset:rect.top-top};
  }
 }
 function save(){
  if(query||!currentUser||view!=='timeline'||!reader.clientHeight)return;
  const anchor=position();
  if(anchor)try{localStorage.setItem(key(),JSON.stringify(anchor));}catch{}
 }
 function restore(){
  try{return JSON.parse(localStorage.getItem(key()));}catch{return null;}
 }
 function align(anchor){
  const card=list.querySelector('[data-memory="'+anchor.id+'"]');
  if(card)reader.scrollTop+=card.getBoundingClientRect().top-readingTop()-anchor.offset;
  last=reader.scrollTop;
 }
 function immersive(enabled){
  if(app.classList.contains('memoir-reading')===enabled)return;
  const top=reader.getBoundingClientRect().top;
  app.classList.toggle('memoir-reading',enabled);
  reader.scrollTop+=reader.getBoundingClientRect().top-top;
  last=reader.scrollTop;
 }
 function groupDates(cards){
  let previous='';
  for(const card of cards){
   const day=card.dataset.day;
   if(day===previous)card.querySelector('time')?.remove();
   else if(!card.querySelector('time')){
    const date=el('time',day.replaceAll('-','.')+'  周'+'日一二三四五六'[new Date(day+'T12:00:00').getDay()],'timeline-date');
    date.dateTime=day;card.prepend(date);
   }
   previous=day;
  }
 }
 function cardFor(row){
  const article=el('article',undefined,'timeline-card');
  article.dataset.memory=row.id;article.dataset.day=row.day;
  const tools=el('details'),toggle=el('summary','•••'),actions=el('div',undefined,'timeline-actions');
  toggle.setAttribute('aria-label','回忆操作');tools.name='timeline-actions';
  const jump=el('button','查看这一天'),edit=el('button','写下我的视角');
  jump.onclick=async()=>{tools.open=false;selected=row.day;month=row.day.slice(0,7);await switchView('calendar');$('#selected-label').scrollIntoView({block:'center'});};
  edit.onclick=()=>{tools.open=false;openEditor(row);};
  actions.append(edit,jump);tools.append(toggle,actions);
  article.append(tools,el('h3',row.title),conversation(row,{showInvite:false}));
  return article;
 }
 function empty(){
  const box=el('div',undefined,'memoir-empty');
  box.append(el('h3',query?'没有找到相关回忆':'你们的故事，从第一条回忆开始'));
  const button=el('button',query?'查看全部回忆':'＋ 写下第一条回忆','primary');
  button.onclick=()=>query?cancelSearch():openEditor();
  if(query||!currentUser.lifecycle?.readonly)box.append(button);
  list.append(box);
 }
 function controls(){
  before.textContent='更早的回忆';next.textContent='继续阅读';
  before.hidden=!start;next.hidden=end>=index.length;
  directory.disabled=!months.length;range.max=Math.max(0,months.length-1);
 }
 async function page(direction,target=0,offset=0){
  if(busy||view!=='timeline')return;
  const v=timelineVersion,reset=direction===0;
  const from=reset?Math.max(0,Math.min(target-3,index.length-batch)):direction<0?Math.max(0,start-batch):end;
  const to=direction<0?start:Math.min(index.length,from+batch);
  if(from>=to)return;
  busy=true;retry.hidden=true;reader.setAttribute('aria-busy','true');
  try{
   const ids=index.slice(from,to).map(r=>r.id);
   const rows=await api('/api/timeline?ids='+ids.join(','));
   if(!valid(v))return;
   const anchor=reset?{id:index[target].id,offset}:position();
   if(!reset&&end-start+to-from>batch*4&&anchor){
    const at=Number(list.querySelector('[data-memory="'+anchor.id+'"]').dataset.index);
    if(direction>0?at<start+batch:at>=end-batch)return;
   }
   const cards=rows.map(row=>{
    const card=cardFor(row);card.dataset.index=from+ids.indexOf(row.id);return card;
   });
   if(reset){list.replaceChildren(...cards);start=from;end=to;reader.scrollTop=0;}
   else if(direction<0){list.prepend(...cards);start=from;}
   else{list.append(...cards);end=to;}
   // Keep a bounded reading window even when browsing years of photos.
   if(end-start>batch*4){
    if(direction>0){start+=batch;while(list.firstChild&&Number(list.firstChild.dataset.index)<start)list.firstChild.remove();}
    else{end-=batch;while(list.lastChild&&Number(list.lastChild.dataset.index)>=end)list.lastChild.remove();}
   }
   groupDates(list.children);
   feedback.textContent=query?'找到 '+index.length+' 段相关回忆':'';
   controls();
   if(anchor&&(!reset||target||offset))align(anchor);
   last=reader.scrollTop;
   if(reader.scrollHeight<=reader.clientHeight+80&&end<index.length)requestAnimationFrame(()=>{if(valid(v))page(1);});
  }catch{
   if(valid(v)){
    if(reset)failure(()=>page(direction,target,offset));
    else{
     const button=direction<0?before:next;
     button.textContent='加载失败，点击重试';
    }
   }
  }finally{if(valid(v)){busy=false;reader.setAttribute('aria-busy','false');}}
 }
 function failure(action){
  feedback.textContent='回忆暂时没有加载成功';retry.hidden=false;retry.onclick=action;
  reader.insertBefore(retry,list);reader.scrollTop=0;
 }
 async function load(){
  const v=++timelineVersion,anchor=position()||(!query&&restore());
  busy=true;retry.hidden=true;directory.disabled=true;hideSlider();$('#status').textContent='';
  if(!list.children.length)feedback.textContent='正在整理你们的回忆…';
  try{
   const rows=await api('/api/timeline/index?q='+encodeURIComponent(query));
   if(!valid(v))return;
   index=rows;months=[];
   rows.forEach((row,i)=>{
    const name=row.day.slice(0,7);
    if(months.at(-1)?.name!==name)months.push({name,first:i,count:0});
    months.at(-1).count++;
   });
   busy=false;start=end=0;
   if(!rows.length){list.replaceChildren();feedback.textContent='';controls();empty();return;}
   const target=rows.findIndex(r=>r.id===anchor?.id);
   await page(0,Math.max(0,target),target<0?0:anchor.offset);
  }catch{if(valid(v)){busy=false;failure(load);}}
 }
 function jump(i){
  if(!months[i])return;
  ++timelineVersion;busy=false;immersive(false);hideSlider();
  page(0,months[i].first);
 }
 directory.onclick=()=>{
  const box=$('#timeline-months');box.replaceChildren();
  $('#timeline-summary').textContent=(query?'搜索结果 · ':'')+index.length+' 段回忆 · '+new Set(index.map(r=>r.day)).size+' 个日子';
  const visible=position();
  const current=index.find(r=>r.id===visible?.id)?.day.slice(0,7);
  let year,grid;
  for(let i=months.length-1;i>=0;i--){
   const {name,count}=months[i];
   if(year!==name.slice(0,4)){year=name.slice(0,4);grid=el('div');box.append(el('h3',year+' 年'),grid);}
   const button=el('button',Number(name.slice(5))+'月');button.append(el('small',count+' 段'));
   if(current===name)button.setAttribute('aria-current','date');
   button.onclick=()=>{sheet.close();jump(i);};grid.append(button);
  }
  sheet.showModal();box.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
 };
 sheet.querySelector('button').onclick=()=>sheet.close();
 function searchMode(open){
  form.hidden=!open;$('#timeline-find').setAttribute('aria-expanded',String(open));
  if(open)input.focus();
 }
 function search(value){
  if(!query)save();
  hideSlider();
  query=value;list.replaceChildren();before.hidden=next.hidden=true;reader.scrollTop=0;load();
 }
 function cancelSearch(){input.value='';searchMode(false);if(query)search('');}
 $('#timeline-find').onclick=()=>form.hidden?searchMode(true):cancelSearch();
 $('#timeline-cancel').onclick=cancelSearch;
 form.onsubmit=e=>{e.preventDefault();input.blur();search(input.value.trim());};
 before.onclick=()=>page(-1);next.onclick=()=>page(1);
 function displayMonth(){
  const label=monthLabel(months[range.value].name);
  slider.querySelector('output').textContent=label;range.setAttribute('aria-valuetext',label);
 }
 function hideSlider(){
  clearTimeout(hideTimer);dragStart=null;slider.classList.remove('dragging');slider.hidden=true;
 }
 function fade(){clearTimeout(hideTimer);hideTimer=setTimeout(hideSlider,1400);}
 function placeSlider(){
  slider.style.left=Math.ceil(reader.getBoundingClientRect().right)+'px';
 }
 window.addEventListener('resize',()=>{if(!slider.hidden)placeSlider();});
 range.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  clearTimeout(hideTimer);dragStart=e.clientY;
 };
 range.onpointermove=e=>{
  if(dragStart!==null&&e.isPrimary&&Math.abs(e.clientY-dragStart)>2)slider.classList.add('dragging');
 };
 range.oninput=displayMonth;
 range.onchange=()=>jump(Number(range.value));
 range.onpointerup=range.onpointercancel=range.onlostpointercapture=range.onblur=()=>{
  if(dragStart===null)return;
  dragStart=null;slider.classList.remove('dragging');fade();
 };
 reader.addEventListener('scroll',()=>{
  if(view!=='timeline'||dragStart!==null)return;
  const y=reader.scrollTop,delta=y-last;
  if(!delta)return;
  last=y;
  if(delta<0||y<2)immersive(false);
  else if(innerWidth<1100&&y>180&&form.hidden&&!reader.querySelector('details[open]'))immersive(true);
  if(months.length>1&&Math.abs(delta)>4){
   const top=readingTop();
   const current=Array.from(list.children).find(c=>c.getBoundingClientRect().bottom>top)?.dataset.day?.slice(0,7);
   range.value=Math.max(0,months.findIndex(m=>m.name===current));displayMonth();placeSlider();slider.hidden=false;fade();
  }
  clearTimeout(saveTimer);saveTimer=setTimeout(save,250);
  if(!busy&&retry.hidden){
   if(delta>0&&end<index.length&&reader.scrollHeight-reader.clientHeight-reader.scrollTop<500)page(1);
   if(delta<0&&start&&reader.scrollTop<300)page(-1);
  }
 },{passive:true});
 reader.addEventListener('click',e=>{if(!e.target.closest('details'))reader.querySelector('details[open]')?.removeAttribute('open');});
 window.addEventListener('pagehide',save);
 function leave(){
  save();clearTimeout(saveTimer);hideSlider();app.classList.remove('memoir-reading');
  index=[];months=[];start=end=last=0;busy=false;query='';input.value='';searchMode(false);
  if(sheet.open)sheet.close();
  $('#timeline-months').replaceChildren();$('#timeline-summary').textContent='';list.replaceChildren();
  before.hidden=next.hidden=true;reader.scrollTop=0;
 }
 return {load,leave};
})();
