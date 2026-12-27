// Dialogs share the browser history: Back dismisses one layer before leaving.
(()=>{
 const key='loveCalendarDialogs',session=String(Date.now())+'-'+Math.random();
 let stack=[],pending=false,serial=0;
 const read=()=>history.state?.[key]?.session===session?history.state[key].tokens:[];
 const state=tokens=>({...history.state,[key]:{session,tokens}});
 history.replaceState(state([]),'');
 const pages=()=>stack.filter(entry=>entry.dialog.hasAttribute?.('data-subpage')&&entry.dialog.open);
 function paintPages(){
  const active=pages().at(-1)?.dialog;
  document.querySelector('#app').inert=!!active;
  document.documentElement.classList.toggle('reading-subpage',!!active);
  for(const {dialog} of pages())dialog.inert=dialog!==active;
 }
 window.backSubpage=(includeMemoir=true)=>{
  const page=pages().at(-1)?.dialog;
  if(document.querySelector('dialog[open]'))return false;
  if(!page)return includeMemoir&&typeof memoirReader!=='undefined'&&memoirReader.back();
  page.close();return true;
 };
 window.closeSubpages=()=>{
  if(!pages().length)return;
  for(const {dialog} of pages().reverse())dialog._closeFromHistory();
  reconcile();
 };
 // Keep the underlying view mounted so edits, search results and scroll positions survive Back.
 for(const page of document.querySelectorAll('section[data-subpage]')){
  let scroller=page;
  // Android WebView can paint its own thumb on a scrolling full-screen page.
  // Keep the header outside the scroll panel. Stickers and books own their panels.
  if(navigator.userAgent.includes('OurDaysAndroid/')&&!navigator.userAgent.includes('OurDaysHarmony/')&&!page.matches('#stickers-dialog,.book-modal')){
   scroller=page.querySelector(':scope > [data-page-scroll]');
   if(!scroller){
    const heading=page.querySelector('.dialog-heading');
    heading.remove();
    scroller=document.createElement('div');
    scroller.setAttribute('data-page-scroll','');
    scroller.append(...page.childNodes);
    page.append(heading,scroller);
   }
   page.classList.add('panel-page');
  }
  Object.defineProperty(page,'open',{get:()=>page.hasAttribute('open')});
  let origin;
  page.openPage=()=>{
   if(page.open)return;
   origin=document.activeElement;
   page.hidden=false;page.setAttribute('open','');
   stack.push({dialog:page,token:++serial});paintPages();reconcile();
   scroller.scrollTop=0;
   page.querySelector('.subpage-back').focus({preventScroll:true});
  };
  page._closeFromHistory=()=>{
   if(!page.open)return;
   page.hidden=true;page.removeAttribute('open');page.inert=false;
   paintPages();origin?.focus({preventScroll:true});origin=null;
   page.dispatchEvent(new Event('close'));
  };
  page.close=()=>{page._closeFromHistory();reconcile();};
 }
 window.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!event.defaultPrevented&&window.backSubpage())event.preventDefault();
 });
 function reconcile(){
  if(pending)return;
  stack=stack.filter(entry=>entry.dialog.open);
  const current=read(),desired=stack.map(entry=>entry.token);
  let common=0;while(common<current.length&&current[common]===desired[common])common++;
  if(current.length>common){pending=true;history.go(common-current.length);return;}
  for(let i=common;i<desired.length;i++)history.pushState(state(desired.slice(0,i+1)),'');
 }
 let memoEditLayer=null;
 window.setMemoEditHistory=active=>{
  if(active&&!memoEditLayer?.open){
   memoEditLayer={open:true,_closeFromHistory(){this.open=false;if(typeof exitMemoEditMode==='function')exitMemoEditMode(false);}};
   stack.push({dialog:memoEditLayer,token:++serial});
  }else if(!active&&memoEditLayer)memoEditLayer.open=false;
  reconcile();
 };
 for(const dialog of document.querySelectorAll('dialog')){
  const show=dialog.showModal.bind(dialog),close=dialog.close.bind(dialog);
  dialog.showModal=()=>{
   if(dialog.open)return;
   // Older Android clients close the first open dialog in DOM order.
   // Keep that order aligned with the visual modal stack before opening.
   const first=document.querySelectorAll('dialog')[0];
   if(first&&first!==dialog&&first.parentNode===dialog.parentNode)first.parentNode?.insertBefore(dialog,first);
   show();stack.push({dialog,token:++serial});reconcile();
  };
  dialog.close=value=>{close(value);stack=stack.filter(entry=>entry.dialog.open);reconcile();};
  // Escape and native close requests use the same history cleanup as buttons.
  dialog.addEventListener('cancel',event=>{event.preventDefault();dialog.close();});
  dialog.addEventListener('close',()=>{if(!dialog.open)reconcile();});
  dialog._closeFromHistory=close;
 }
 window.addEventListener('popstate',()=>{
  if(pending){pending=false;reconcile();return;}
  const target=read();
  for(const entry of [...stack].reverse())if(!target.includes(entry.token))entry.dialog._closeFromHistory();
  stack=stack.filter(entry=>entry.dialog.open&&target.includes(entry.token));
  // Forward must not resurrect a dismissed editor or an old private dialog.
  history.replaceState(state(stack.map(entry=>entry.token)),'');
 });
})();

// Freeze the document behind any modal, including nested settings dialogs.
(()=>{
 if(typeof MutationObserver==='undefined')return;
 let saved=null;
 const body=document.body;
 function syncScrollLock(){
  const open=document.querySelector('dialog[open]');
  if(open&&!saved){
   saved={y:window.scrollY,x:window.scrollX,position:body.style.position,top:body.style.top,left:body.style.left,width:body.style.width,overflow:body.style.overflow};
   body.style.position='fixed';body.style.top=-saved.y+'px';body.style.left=-saved.x+'px';body.style.width='100%';body.style.overflow='hidden';
  }else if(!open&&saved){
   const previous=saved;saved=null;
   for(const key of ['position','top','left','width','overflow'])body.style[key]=previous[key];
   window.scrollTo({left:previous.x,top:previous.y,behavior:'instant'});
  }
 }
 const observer=new MutationObserver(syncScrollLock);
 for(const dialog of document.querySelectorAll('dialog'))observer.observe(dialog,{attributes:true,attributeFilter:['open']});
 document.addEventListener('touchmove',event=>{if(document.querySelector('dialog[open]')&&!event.target.closest('dialog[open]'))event.preventDefault();},{passive:false});
 syncScrollLock();
})();
