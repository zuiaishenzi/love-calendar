const memoirReader=(()=>{
 const app=$('#app'),reader=$('#memoir'),list=$('#timeline-list'),heading=reader.querySelector('.memoir-heading');
 const sheet=$('#timeline-sheet'),directory=$('#timeline-directory'),form=$('#timeline-search'),input=form.querySelector('input');
 const slider=$('#timeline-slider'),thumb=slider.querySelector('[role=slider]'),feedback=$('#timeline-feedback'),retry=$('#timeline-retry');
 const before=$('#timeline-before'),next=$('#timeline-next'),batch=20;
 let index=[],months=[],start=0,end=0,query='',busy=false,last=0,drag=null,hideTimer,scrollTime=0,saveTimer;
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
 function align(anchor,seek=false){
  const card=list.querySelector('[data-memory="'+anchor.id+'"]');
  if(!card)return;
  if(seek)list.style.removeProperty('padding-bottom');
  const y=reader.scrollTop+card.getBoundingClientRect().top-readingTop()-anchor.offset;
  // Allow a short final month to reach the reading edge without adding a whole blank page.
  if(seek&&end===index.length){
   const missing=Math.ceil(y)-(reader.scrollHeight-reader.clientHeight);
   if(missing>0)list.style.paddingBottom=(parseFloat(getComputedStyle(list).paddingBottom)+missing)+'px';
  }
  reader.scrollTop=seek?Math.ceil(y):y;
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
  const jump=el('button','查看这一天'),edit=el('button',perspectiveAction(row));
  jump.onclick=async()=>{tools.open=false;selected=row.day;month=row.day.slice(0,7);await switchView('calendar');$('#selected-label').scrollIntoView({block:'center'});};
  edit.onclick=()=>{tools.open=false;openEditor(row);};
  actions.append(edit,jump);tools.append(toggle,actions);
  article.append(tools,el('h3',row.title),conversation(row,{showInvite:false}));
  return article;
 }
 function empty(){
  const box=emptyState(query?'没有找到相关回忆':'还没有回忆',query?'试试更短的关键词，或回到全部回忆。':'从今天的一件小事写起吧。','memoir-empty');
  const button=el('button',query?'查看全部回忆':'＋ 写下第一条回忆','primary');
  button.onclick=()=>query?cancelSearch():openEditor();
  if(query||!currentUser.lifecycle?.readonly)box.append(button);
  list.append(box);
 }
 function controls(){
  before.textContent='更早的回忆';next.textContent='继续阅读';
  before.hidden=!start;next.hidden=end>=index.length;
  directory.disabled=!months.length;thumb.setAttribute('aria-valuemax',Math.max(0,months.length-1));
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
   if(reset){list.style.removeProperty('padding-bottom');list.replaceChildren(...cards);start=from;end=to;reader.scrollTop=0;}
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
   if(anchor&&(!reset||target||offset))align(anchor,reset);
   last=reader.scrollTop;
   syncSlider();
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
    row.month=months.length-1;months.at(-1).count++;
   });
   busy=false;start=end=0;
   if(!rows.length){list.style.removeProperty('padding-bottom');list.replaceChildren();feedback.textContent='';controls();empty();return;}
   const target=rows.findIndex(r=>r.id===anchor?.id);
   await page(0,Math.max(0,target),target<0?0:anchor.offset);
  }catch{if(valid(v)){busy=false;failure(load);}}
 }
 function jump(i){
  if(!months[i])return;
  ++timelineVersion;busy=false;immersive(false);hideSlider();
  page(0,months[i].first);
 }
 sheet.addEventListener('click',event=>{
  if(event.target!==sheet)return;
  const r=sheet.getBoundingClientRect();
  if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)sheet.close();
 });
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
 const hint=slider.querySelector('output');
 function showMonth(i){
  const label=monthLabel(months[i].name);
  thumb.setAttribute('aria-valuenow',i);
  thumb.setAttribute('aria-valuetext',label);
  if(hint.textContent!==label)hint.textContent=label;
 }
 function hideSlider(){
  clearTimeout(hideTimer);clearTimeout(drag?.timer);clearTimeout(drag?.pending);drag=null;scrollTime=0;
  slider.classList.remove('dragging');slider.style.removeProperty('--rail-opacity');slider.hidden=true;
 }
 function travel(){return Math.max(1,slider.clientHeight-thumb.offsetHeight);}
 function syncSlider(resized=false){
  if(drag||view!=='timeline'||!index.length||!list.firstElementChild)return;
  const bounds=reader.getBoundingClientRect(),max=reader.scrollHeight-reader.clientHeight;
  if(max<=0){slider.hidden=true;return;}
  // Keep the track still while the navigation slides out of the reading area.
  slider.style.left=Math.ceil(bounds.right)+'px';
  if(slider.hidden||resized||!app.classList.contains('memoir-reading')){
   slider.style.top=(bounds.top+8)+'px';
   slider.style.height=Math.max(44,bounds.height-16)+'px';
  }
  if(slider.hidden)slider.hidden=false;
  const top=readingTop();
  // The DOM contains only a moving window. Interpolate inside the visible
  // card against the complete index so paging cannot reset the thumb.
  let progress=1,month=months.length-1;
  for(const card of list.children){
   const rect=card.getBoundingClientRect();
   if(rect.bottom<=top)continue;
   const row=Number(card.dataset.index);
   if(!index[row])return;
   month=index[row].month;
   progress=(row+Math.max(0,(top-rect.top)/rect.height))/index.length;
   break;
  }
  if(!start&&end===index.length)progress=reader.scrollTop/max;
  else if(end===index.length&&max-reader.scrollTop<1)progress=1;
  thumb.style.transform='translateY('+progress*travel()+'px)';
  showMonth(month);
 }
 function reveal(delta){
  const now=performance.now(),speed=Math.abs(delta)/Math.max(8,Math.min(50,now-scrollTime));
  scrollTime=now;
  slider.style.setProperty('--rail-opacity',speed<0.24?0:Math.min(1,speed/1.3));
  clearTimeout(hideTimer);
  hideTimer=setTimeout(()=>slider.style.removeProperty('--rail-opacity'),320);
 }
 window.addEventListener('resize',()=>syncSlider(true));
 slider.oncontextmenu=e=>e.preventDefault();
 slider.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||drag||!months.length)return;
  e.preventDefault();syncSlider();clearTimeout(hideTimer);
  slider.setPointerCapture(e.pointerId);
  const current=Number(thumb.getAttribute('aria-valuenow'));
  drag={id:e.pointerId,origin:position(),y:e.clientY,offset:thumb.getBoundingClientRect().top-slider.getBoundingClientRect().top,current,target:current};
  drag.timer=setTimeout(()=>{
   drag.active=true;slider.classList.add('dragging');
  },260);
 };
 function followMonth(state,i,immediate=false){
  clearTimeout(state.pending);state.pending=null;
  // Invalidate a previous fetch before using a cached card or queuing a new fetch.
  ++timelineVersion;busy=false;retry.hidden=true;reader.setAttribute('aria-busy','false');
  const origin=i===state.current&&state.origin;
  const target=origin?index.findIndex(row=>row.id===origin.id):months[i].first;
  const anchor=origin||{id:index[target].id,offset:0};
  const card=list.querySelector('[data-memory="'+anchor.id+'"]');
  if(card){
   align(anchor,true);
   if(end===index.length||card.getBoundingClientRect().top<=readingTop()+anchor.offset+1)return;
  }
  const loadTarget=()=>{
   state.pending=null;
   page(0,target,anchor.offset);
  };
  // Skip intermediate requests when a single swipe crosses several unloaded months.
  if(immediate)loadTarget();
  else state.pending=setTimeout(loadTarget,65);
 }
 slider.onpointermove=e=>{
  if(!drag?.active||drag.id!==e.pointerId)return;
  const distance=travel(),offset=Math.min(distance,Math.max(0,drag.offset+e.clientY-drag.y));
  // Start at the month under the reading edge, even on a short last page.
  const previous=drag.target,delta=e.clientY-drag.y;
  if(Math.abs(delta)<2)drag.target=drag.current;
  else if(delta<0)drag.target=Math.round(drag.current*offset/Math.max(1,drag.offset));
  else drag.target=drag.current+Math.round((months.length-1-drag.current)*(offset-drag.offset)/Math.max(1,distance-drag.offset));
  thumb.style.transform='translateY('+offset+'px)';
  showMonth(drag.target);
  if(previous!==drag.target)followMonth(drag,drag.target);
 };
 function finishDrag(e){
  if(!drag||e.pointerId!==drag.id)return;
  const {current,target,timer,pending}=drag;
  clearTimeout(timer);
  if(e.type!=='pointerup'&&target!==current)followMonth(drag,current,true);
  else if(pending)followMonth(drag,target,true);
  drag=null;slider.classList.remove('dragging');slider.style.removeProperty('--rail-opacity');
  if(!busy)syncSlider();
 }
 slider.onpointerup=slider.onpointercancel=slider.onlostpointercapture=finishDrag;
 thumb.onkeydown=e=>{
  const i=Number(thumb.getAttribute('aria-valuenow'));
  const target={Home:0,End:months.length-1,ArrowUp:i-1,ArrowDown:i+1}[e.key];
  if(typeof target==='number'){e.preventDefault();jump(target);}
 };
 reader.addEventListener('scroll',()=>{
  if(view!=='timeline'||drag)return;
  const y=reader.scrollTop,delta=y-last;
  if(!delta)return;
  last=y;
  if(delta<0||y<2)immersive(false);
  else if(innerWidth<1100&&y>180&&form.hidden&&!reader.querySelector('details[open]'))immersive(true);
  syncSlider();reveal(delta);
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
  $('#timeline-months').replaceChildren();$('#timeline-summary').textContent='';list.style.removeProperty('padding-bottom');list.replaceChildren();
  before.hidden=next.hidden=true;reader.scrollTop=0;
 }
 return {load,leave};
})();
