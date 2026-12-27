const memoirReader=(()=>{
 const app=$('#app'),reader=$('#memoir'),list=$('#timeline-list'),heading=reader.querySelector('.memoir-heading');
 const sheet=$('#timeline-sheet'),directory=$('#timeline-directory'),form=$('#timeline-search'),input=form.querySelector('input');
 const slider=$('#timeline-slider'),thumb=slider.querySelector('[role=slider]'),feedback=$('#timeline-feedback'),retry=$('#timeline-retry');
 const before=$('#timeline-before'),next=$('#timeline-next'),batch=20;
 const summary=el('p',undefined,'memoir-count'),pullHint=el('div',undefined,'memoir-pull');
 summary.hidden=pullHint.hidden=true;
 next.after(summary);reader.after(pullHint);
 const continuousButton=/OurDays(?:Android|Harmony|Windows)\//.test(navigator.userAgent)?null:el('button','‹ 返回连续浏览');
 if(continuousButton){
  continuousButton.id='timeline-continuous';continuousButton.hidden=true;
  continuousButton.onclick=back;$('#timeline-find').before(continuousButton);
 }
 let active=null,pull=null,returnPoint=null;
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
  if(returnPoint||query||!currentUser||view!=='timeline'||!reader.clientHeight)return;
  const anchor=position();
  if(anchor)try{localStorage.setItem(key(),JSON.stringify(anchor));}catch{}
 }
 function restore(){
  try{return JSON.parse(localStorage.getItem(key()));}catch{return null;}
 }
 function align(anchor,seek=false){
  const card=list.querySelector('[data-memory="'+anchor.id+'"]');
  if(!card)return;
  const y=reader.scrollTop+card.getBoundingClientRect().top-readingTop()-anchor.offset;
  reader.scrollTop=seek?Math.ceil(y):y;
  last=reader.scrollTop;
 }
 function immersive(enabled){
  if(app.classList.contains('memoir-reading')===enabled)return;
  const top=reader.getBoundingClientRect().top,atTop=reader.scrollTop<=1;
  app.classList.toggle('memoir-reading',enabled);
  if(!atTop)reader.scrollTop+=reader.getBoundingClientRect().top-top;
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
  const tools=el('details'),toggle=el('summary'),actions=el('div',undefined,'timeline-actions');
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
  before.hidden=!active||start<=active.first;next.hidden=!active||end>=active.first+active.count;
  summary.hidden=!active?.name||!next.hidden;
  if(active?.name)summary.textContent='♡ 本月共 '+active.count+(query?' 段相关回忆':' 段回忆');
  directory.disabled=!months.length;thumb.setAttribute('aria-valuemax',Math.max(0,months.length-1));
 }
 async function page(direction,target=0,offset=0,atEnd=false){
  if(busy||view!=='timeline')return;
  const v=timelineVersion,reset=direction===0;
  const part=reset?(returnPoint?months[index[target]?.month]:{first:0,count:index.length}):active;
  if(!part)return;
  const limit=part.first+part.count;
  const from=reset?Math.max(part.first,Math.min(target-3,limit-batch)):direction<0?Math.max(part.first,start-batch):end;
  const to=direction<0?start:Math.min(limit,from+batch);
  if(from>=to)return;
  busy=true;retry.hidden=true;reader.setAttribute('aria-busy','true');
  try{
   const ids=index.slice(from,to).map(r=>r.id);
   const rows=await api('/api/timeline?ids='+ids.join(',')+(part.name?'&month='+part.name:''));
   if(!valid(v))return;
   const anchor=reset?{id:index[target].id,offset}:position();
   if(!reset&&end-start+to-from>batch*4&&anchor){
    const at=Number(list.querySelector('[data-memory="'+anchor.id+'"]').dataset.index);
    if(direction>0?at<start+batch:at>=end-batch)return;
   }
   const cards=rows.map(row=>{
    const card=cardFor(row);card.dataset.index=from+ids.indexOf(row.id);return card;
   });
   if(reset){active=part;list.replaceChildren(...cards);start=from;end=to;reader.scrollTop=0;}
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
   if(atEnd)reader.scrollTop=reader.scrollHeight;
   else if(anchor&&(!reset||target!==part.first||offset))align(anchor,reset);
   last=reader.scrollTop;
   syncSlider();
   if(reader.scrollHeight<=reader.clientHeight+80&&!next.hidden)requestAnimationFrame(()=>{if(valid(v))page(1);});
   return true;
  }catch{
   if(valid(v)){
    if(reset)failure(()=>page(direction,target,offset,atEnd));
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
   busy=false;start=end=0;active=null;
   if(!rows.length){resetMonth();list.replaceChildren();feedback.textContent='';controls();empty();return;}
   const target=rows.findIndex(r=>r.id===anchor?.id);
   await page(0,Math.max(0,target),target<0?0:anchor.offset);
  }catch{if(valid(v)){busy=false;failure(load);}}
 }
 function enterMonth(){
  if(returnPoint)return;
  save();
  returnPoint=position()||{id:index[0].id,offset:0};
  if(continuousButton)continuousButton.hidden=false;
 }
 function resetMonth(){
  returnPoint=null;
  if(continuousButton)continuousButton.hidden=true;
 }
 function back(){
  if(view!=='timeline'||!returnPoint)return false;
  const {id,offset}=returnPoint;
  resetMonth();
  ++timelineVersion;busy=false;hideSlider();immersive(false);
  const target=index.findIndex(row=>row.id===id);
  page(0,Math.max(0,target),target<0?0:offset);
  return true;
 }
 function jump(i,atEnd=false){
  if(!months[i])return;
  enterMonth();
  ++timelineVersion;busy=false;immersive(false);hideSlider();
  const {first,count}=months[i];
  return page(0,atEnd?first+count-1:first,0,atEnd);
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
  const current=active?.name||index.find(row=>row.id===visible?.id)?.day.slice(0,7);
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
  hideSlider();resetMonth();
  query=value;list.replaceChildren();summary.hidden=before.hidden=next.hidden=true;reader.scrollTop=0;load();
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
  cancelPull();
  clearTimeout(hideTimer);clearTimeout(drag?.timer);clearTimeout(drag?.pending);drag=null;scrollTime=0;
  slider.classList.remove('dragging');slider.style.removeProperty('--rail-opacity');slider.hidden=true;
 }
 function travel(){return Math.max(1,slider.clientHeight-thumb.offsetHeight);}
 function syncSlider(resized=false){
  if(drag||view!=='timeline'||!index.length||!list.firstElementChild)return;
  // A short month reached by the thumb may never emit another scroll event.
  if(reader.scrollTop<=1)immersive(false);
  const bounds=reader.getBoundingClientRect(),max=reader.scrollHeight-reader.clientHeight;
  if(max<=0&&months.length<2){slider.hidden=true;return;}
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
  enterMonth();
  clearTimeout(state.pending);state.pending=null;
  // Invalidate a previous fetch before using a cached card or queuing a new fetch.
  ++timelineVersion;busy=false;retry.hidden=true;reader.setAttribute('aria-busy','false');
  const origin=i===state.current&&state.origin;
  const target=origin?index.findIndex(row=>row.id===origin.id):months[i].first;
  const anchor=origin||{id:index[target].id,offset:0};
  const card=list.querySelector('[data-memory="'+anchor.id+'"]');
  if(card&&active?.name){align(anchor,true);return;}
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
 function cancelPull(){
  pull=null;pullHint.hidden=true;
 }
 function atBoundary(direction){
  return direction<0?before.hidden&&reader.scrollTop<=1:
   next.hidden&&reader.scrollHeight-reader.clientHeight-reader.scrollTop<=1;
 }
 reader.addEventListener('touchstart',e=>{
  cancelPull();
  if(e.touches.length!==1||busy||drag||!active?.name||!returnPoint||!retry.hidden||
     e.target.closest('.memoir-heading,details,input,textarea,audio,video,#memoir>button'))return;
  const {clientX:x,clientY:y}=e.touches[0];
  pull={x,y,edgeTop:atBoundary(-1),edgeBottom:atBoundary(1),distance:0};
 },{passive:true});
 reader.addEventListener('touchmove',e=>{
  if(!pull)return;
  if(e.touches.length!==1||busy||drag)return cancelPull();
  const {clientX:x,clientY:y}=e.touches[0];
  if(!pull.direction&&Math.abs(x-pull.x)>Math.max(10,Math.abs(y-pull.y)))return cancelPull();
  const direction=pull.direction||(y>pull.y?-1:1);
  // Count only finger movement beyond the edge. A fling cannot turn the page.
  const alreadyAtEdge=direction<0?pull.edgeTop:pull.edgeBottom;
  pull.edgeTop=atBoundary(-1);pull.edgeBottom=atBoundary(1);
  if(!alreadyAtEdge||!(direction<0?pull.edgeTop:pull.edgeBottom)){
   pull.y=y;pull.distance=0;pullHint.hidden=true;return;
  }
  const target=index[active.first].month+direction;
  if(!months[target])return;
  const distance=(pull.y-y)*direction;
  if(distance>0&&e.cancelable)e.preventDefault();
  pull.distance=distance;
  pullHint.hidden=distance<20;
  if(pullHint.hidden)return;
  pull.direction=direction;pull.target=target;
  const ready=distance>=80;
  pullHint.textContent=(ready?'松开进入 ':direction<0?'↓ 下拉查看 ':'↑ 上拉查看 ')+monthLabel(months[target].name);
  const bounds=reader.getBoundingClientRect(),inset=Math.min(100,distance)*0.5+18;
  pullHint.style.top=(direction<0?readingTop()+inset:bounds.bottom-inset)+'px';
 },{passive:false});
 reader.addEventListener('touchcancel',cancelPull);
 reader.addEventListener('touchend',async e=>{
  const gesture=pull;
  cancelPull();
  if(!gesture||busy||drag||gesture.distance<80||!atBoundary(gesture.direction))return;
  if(e.cancelable)e.preventDefault();
  // Let a native pan finish against the old boundary before replacing the list.
  const v=timelineVersion;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(!valid(v)||pull||drag||!atBoundary(gesture.direction))return;
  if(await jump(gesture.target,gesture.direction<0)&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
   list.animate([{opacity:0.5,transform:'translateY('+gesture.direction*24+'px)'},{opacity:1,transform:'none'}],{duration:280,easing:'ease-out'});
  }
 },{passive:false});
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
   if(delta>0&&!next.hidden&&reader.scrollHeight-reader.clientHeight-reader.scrollTop<500)page(1);
   if(delta<0&&!before.hidden&&reader.scrollTop<300)page(-1);
  }
 },{passive:true});
 reader.addEventListener('click',e=>{if(!e.target.closest('details'))reader.querySelector('details[open]')?.removeAttribute('open');});
 window.addEventListener('pagehide',save);
 function leave(){
  save();clearTimeout(saveTimer);hideSlider();app.classList.remove('memoir-reading');
  index=[];months=[];start=end=last=0;busy=false;query='';input.value='';searchMode(false);
  if(sheet.open)sheet.close();
  $('#timeline-months').replaceChildren();$('#timeline-summary').textContent='';list.replaceChildren();
  active=null;summary.hidden=true;resetMonth();
  before.hidden=next.hidden=true;reader.scrollTop=0;
 }
 return {load,leave,back};
})();
