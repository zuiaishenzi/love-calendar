(()=>{
 const base='/api/memoir/exports',dialog=$('#book-dialog'),form=$('#book-form'),sample=$('#book-sample'),consent=$('#book-consent');
 const summary=$('#book-summary'),preview=$('#book-preview'),start=$('#book-start'),stop=$('#book-stop'),download=$('#book-download');
 const themes={story:'岁岁同页',letter:'见字如面',gallery:'光影之间',journal:'拾光手记',night:'星河长明'};
 const phases={queue:'等待生成',speech:'正在转写语音',html:'正在制作电子版',pdf:'正在排版 PDF',pack:'正在整理书架与文件',done:'纪念册已备好',failed:'未能完成导出'};
 let serial=0,timer,plan,task,owner,busy=false;
 const size=n=>n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(1)+' MB';
 const key=()=> 'memoir-task-'+currentUser?.id;
 function remember(id){
  task=id;
  try{if(id)sessionStorage.setItem(key(),id);else sessionStorage.removeItem(key());}catch{}
 }
 function cover(year,names){
  const node=el('div',undefined,'cover');
  node.append(el('div',year,'year'),el('h1','岁岁同页'),el('div',names,'signature'));
  return node;
 }
 for(const [value,name] of Object.entries(themes)){
  const label=el('label'),input=el('input'),mini=el('span',undefined,'edition mini '+(value==='story'?'classic':value));
  input.type='radio';input.name='theme';input.value=value;input.defaultChecked=value==='story';
  mini.setAttribute('aria-hidden','true');mini.append(cover(String(new Date().getFullYear()),'年 度 珍 藏'));
  label.append(input,mini,el('span',name));$('#book-themes').append(label);
 }
 function clearPassword(){$('#book-password').value=$('#book-repeat').value='';}
 function message(text,ok=false){
  summary.textContent=text;preview.disabled=start.disabled=!ok;
 }
 function settings(show){
  form.hidden=$('#book-actions').hidden=!show;$('#book-result').hidden=show;
 }
 function selection(){
  const data=new FormData(form);
  return {scope:data.get('scope'),years:data.getAll('year'),theme:data.get('theme'),formats:data.getAll('format'),paperSize:data.get('paper')};
 }
 function update(){
  clearTimeout(timer);plan=null;
  const ticket=++serial,options=selection(),pdf=options.formats.includes('pdf'),html=options.formats.includes('html');
  $('#book-paper').hidden=!pdf;
  $('#book-format-hint').textContent=html?'电子版保留原始影音，可离线阅读。':'PDF 保留影音纪念卡片，不附原始录音和视频。';
  $('#book-year-group').hidden=options.scope==='all';
  $('#book-all').checked=options.years.length===$('#book-years').children.length;
  $('#book-all').indeterminate=options.years.length>0&&!$('#book-all').checked;
  $('#book-secret').hidden=!$('#book-lock').checked;
  if($('#book-secret').hidden)clearPassword();
  if(!options.formats.length)return message('请选择至少一种导出格式。');
  if(options.scope==='year'&&!options.years.length)return message('请选择至少一个年份。');
  message('正在整理回忆…');
  timer=setTimeout(async()=>{
   try{
    const info=await api(base+'/preview','POST',options);
    if(ticket!==serial||!dialog.open)return;
    plan={info,options,token:crypto.randomUUID?.()||String(Date.now())};
    const packed=info.files>1||$('#book-lock').checked;
    const hint=html&&info.bytes>100*1024*1024&&info.volumes===1?'　影音较多，建议按年分册。':'';
    const stats=[info.memories+' 段回忆',info.volumes+' 册',info.files+' 份文件'];
    if(packed)stats.push(info.files>1?'ZIP 含书架':'加密 ZIP');
    if(html&&info.bytes)stats.push('内嵌媒体约 '+size(info.bytes*4/3));
    message(stats.join(' · ')+hint,true);
   }catch(e){if(ticket===serial)message(e.message);}
  },140);
 }
 form.onchange=e=>{
  if(e.target.type==='password'||busy)return;
  if(e.target.id==='book-all')for(const node of form.querySelectorAll('[name=year]'))node.checked=e.target.checked;
  update();
 };
 form.onsubmit=e=>e.preventDefault();
 async function configure(){
  settings(true);form.reset();clearPassword();$('#book-years').replaceChildren();
  $('#book-paper').hidden=$('#book-secret').hidden=$('#book-year-group').hidden=true;
  message('正在读取年份…');
  const ticket=++serial;form.inert=true;
  try{
   const years=await api(base+'/years');
   if(ticket!==serial||!dialog.open)return;
   form.inert=false;
   if(!years.length)return message('还没有回忆，记录后再来制作纪念册吧。');
   for(const {year,count} of years){
    const label=el('label'),input=el('input');
    input.type='checkbox';input.name='year';input.value=year;input.checked=true;
    label.append(input,year+' 年 · '+count+' 条');$('#book-years').append(label);
   }
   update();
  }catch(e){if(ticket===serial)message(e.message);}
 }
 preview.onclick=()=>{
  if(!plan)return;
  const {options,info}=plan,m=info.sample;
  const edition=el('div',undefined,'edition '+(options.theme==='story'?'classic':options.theme)),inner=el('div',undefined,'inner');
  const heading=el('div',undefined,'heading'),pair=el('div',undefined,m.views.length>1?'pair':'single');
  heading.append(el('time',m.day),el('h3',m.title));inner.append(heading,pair);
  for(const v of m.views){
   const view=el('section',undefined,'voice');
   view.append(el('span',v.name,'byline'));
   if(v.photo){
    const frame=el('div',undefined,'spread'),img=el('img');img.src='/api/photos/'+v.photo+'?size=thumb';img.alt='回忆照片';frame.append(img);view.append(frame);
   }
   if(v.body){
    const body=el('p',v.body);
    if(v.photo&&options.theme!=='gallery')view.lastChild.before(body);else view.append(body);
   }
   if(v.attachments)view.append(el('div',v.attachments+' 份影音纪念','caption'));
   pair.append(view);
  }
  if(m.messages)inner.append(el('div','收藏的对话 · '+m.messages+' 条','caption'));
  const front=cover(options.scope==='year'?m.day.slice(0,4):info.range,info.authors.join(' · '));
  front.append(el('div',options.scope==='year'?'年度纪念册':'回忆合册','folio'));
  if(options.formats.includes('pdf')){
   edition.classList.add('paper',options.paperSize);
  }
  edition.append(front,inner);
  $('#book-pages').replaceChildren(edition);
  $('#sample-title').textContent=themes[options.theme]+(options.formats.includes('pdf')?' · '+options.paperSize:'')+' 样张';
  sample.showModal();$('#book-pages').scrollTop=0;
 };
 sample.addEventListener('close',()=>{if(!sample.open)$('#book-pages').replaceChildren();});
 async function poll(){
  clearTimeout(timer);
  const id=task,stamp=serial;
  if(!id||!dialog.open||owner!==currentUser?.id)return;
  try{
   const s=await api(base+'/'+id);
   if(stamp!==serial||id!==task)return;
   const done=s.phase==='done',ended=done||s.phase==='failed';
   $('#book-phase').textContent=phases[s.phase];
   const progress=$('#book-progress');progress.hidden=ended;
   if(s.phase==='queue')progress.removeAttribute('value');
   else{progress.max=s.total;progress.value=s.current;}
   $('#book-detail').textContent=done?s.name+' · '+size(s.size)+(s.name.endsWith('.zip')?'\n请先完整解压，再打开文件。':'')+(s.skipped?'\n'+s.skipped+' 段语音仅保留卡片。':'')+'\n请在 30 分钟内保存。':s.error||('已完成 '+s.current+' / '+s.total+(s.phase==='speech'?' 段录音':' 份文件')+'。可以关闭窗口，稍后回来查看。');
   stop.textContent=ended?'重新制作':'取消导出';stop.dataset.ended=String(ended);
   if(done){download.href=base+'/'+id+'/file';download.download=s.name;download.hidden=false;}
   if(!ended)timer=setTimeout(poll,1100);
  }catch(e){
   if(stamp!==serial||task!==id)return;
   $('#book-phase').textContent='暂时无法获取进度';$('#book-detail').textContent=e.message;
   if(e.message.includes('过期')){stop.textContent='重新制作';stop.dataset.ended='true';}
   else timer=setTimeout(poll,3500);
  }
 }
 function showTask(){
  settings(false);download.hidden=true;download.removeAttribute('href');$('#book-phase').textContent='正在获取进度';
  $('#book-detail').textContent='';stop.dataset.ended='false';stop.textContent='取消导出';stop.disabled=false;$('#book-progress').removeAttribute('value');
  poll();
 }
 stop.onclick=async()=>{
  const id=task;
  try{
   stop.disabled=true;
   if(stop.dataset.ended!=='true')await api(base+'/'+id,'DELETE');
   if(id!==task||owner!==currentUser?.id)return;
   clearTimeout(timer);remember(null);configure();
  }catch(e){$('#book-detail').textContent=e.message;}finally{stop.disabled=false;}
 };
 async function submit(transcribe){
  if(!plan||busy)return;
  const {info,options}=plan;
  const legacy=transcribe&&$('#book-legacy').checked;
  if(consent.open)consent.close();
  const stamp=++serial,account=owner;
  busy=true;message('正在提交…');form.inert=true;
  try{
   const result=await api(base,'POST',{...options,version:info.version,transcribe,legacy,password:$('#book-password').value,token:plan.token});
   if(account!==currentUser?.id)return;
   remember(result.id);clearPassword();
   if(dialog.open)showTask();
  }catch(e){
   if(stamp===serial){message(e.message,true);if(e.message.includes('变化'))update();}else if(dialog.open)configure();
  }finally{busy=false;form.inert=false;}
 }
 start.onclick=()=>{
  if(!plan)return;
  const password=$('#book-password').value;
  if($('#book-lock').checked&&(password.length<8||password!==$('#book-repeat').value)){
   message('请输入两次相同的密码，至少 8 个字符。',true);$('#book-password').focus();return;
  }
  const {info,options}=plan,c=info.counts;
  if(!options.formats.includes('pdf')||info.readonly||!c.new&&!c.legacy)return submit(false);
  $('#book-legacy').checked=false;$('#book-legacy-wrap').hidden=!c.legacy;
  $('#book-legacy-count').textContent='（'+c.legacy+' 条）';
  $('#book-voices').textContent='已转写 '+c.cached+' 条 · 待识别 '+c.new+' 条 · 已知超限 '+c.over+' 条';
  consent.showModal();
 };
 $('#book-skip').onclick=()=>submit(false);
 $('#book-recognize').onclick=()=>submit(true);
 for(const button of document.querySelectorAll('[data-open-book]'))button.onclick=e=>{
  e.preventDefault();if(!currentUser)return;
  if($('#timeline-sheet').open)$('#timeline-sheet').close();
  owner=currentUser.id;task=null;
  try{task=sessionStorage.getItem(key());}catch{}
  dialog.showModal();
  if(task)showTask();else if(!busy)configure();
 };
 dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  ++serial;clearTimeout(timer);plan=null;clearPassword();download.removeAttribute('href');
  $('#book-years').replaceChildren();
 });
})();
