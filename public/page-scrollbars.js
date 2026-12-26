// One transient indicator for the current scroll surface. The memoir owns its month slider.
(()=>{
 const root=document.documentElement;
 if(!/OurDays(Android|Harmony)\//.test(navigator.userAgent)&&!matchMedia('(pointer:coarse)').matches){
  // Desktop keeps native hit testing, including thumb dragging and high contrast mode.
  let visible,timer;
  function clear(){visible?.classList.remove('scroll-feedback');visible=null;}
  function show(node){
   if(node!==visible){clear();visible=node;node.classList.add('scroll-feedback');}
   clearTimeout(timer);timer=setTimeout(clear,400);
  }
  document.addEventListener('scroll',event=>{
   const node=event.target===document?root:event.target;
   if(node instanceof Element&&!node.closest('#memoir'))show(node);
  },{capture:true,passive:true});
  document.addEventListener('pointermove',event=>{
   if(event.clientX>innerWidth-14)show(root);
   else if(event.target instanceof Element&&event.target.scrollHeight>event.target.clientHeight+2&&
           event.clientX>event.target.getBoundingClientRect().right-14)show(event.target);
  },{passive:true});
  return;
 }
 root.classList.add('transient-rails');
 const rail=document.createElement('div'),thumb=document.createElement('i');
 rail.className='page-scrollbar';rail.setAttribute('aria-hidden','true');rail.append(thumb);
 let current,last=0,offset=0,timer,drag,scale;
 function hide(){
  clearTimeout(timer);rail.classList.remove('moving');drag=null;
 }
 function fade(){
  clearTimeout(timer);timer=setTimeout(hide,400);
 }
 function draw(node){
  const doc=node===document.scrollingElement;
  const max=node.scrollHeight-node.clientHeight;
  if(max<=2)return hide();
  const host=node.closest('dialog[open]')||document.body;
  if(rail.parentNode!==host)host.append(rail);
  const bounds=doc?{right:innerWidth,top:0,bottom:innerHeight}:node.getBoundingClientRect();
  let top=Math.max(0,bounds.top),bottom=Math.min(innerHeight,bounds.bottom);
  if(doc){
   const nav=document.querySelector('.view-switch')?.getBoundingClientRect();
   if(nav?.height&&nav.bottom>=innerHeight-8)bottom=nav.top;
   else if(nav?.height&&nav.top>=0)top=nav.bottom;
  }
  const height=bottom-top-20;
  if(height<45)return hide();
  const length=Math.min(height-2,Math.max(28,height*node.clientHeight/node.scrollHeight));
  scale=(height-length)/max;
  const x=Math.min(innerWidth-7,bounds.right+(node.hasAttribute('data-page-scroll')?2:-7));
  rail.style.left=x+'px';rail.style.top=(top+10)+'px';rail.style.height=height+'px';
  thumb.style.cssText='height:'+length+'px;top:'+Math.min(height-length,Math.max(0,node.scrollTop*scale))+'px;';
  return true;
 }
 document.addEventListener('scroll',event=>{
  const node=event.target===document?document.scrollingElement:event.target;
  if(!(node instanceof Element)||node.closest('#memoir,#timeline-slider,#photo-viewer,[inert]'))return;
  const modal=document.querySelector('dialog[open]');
  if(modal&&!modal.contains(node)||root.classList.contains('reading-subpage')&&!modal&&!node.closest('[data-subpage]'))return;
  const now=performance.now();
  if(node!==current){hide();current=node;last=0;}
  const speed=last&&now-last<180?Math.abs(node.scrollTop-offset)/Math.max(8,now-last):0;
  last=now;offset=node.scrollTop;
  if(!drag&&speed<.24){
   if(speed>0&&rail.classList.contains('moving'))rail.style.opacity='.25';
   return;
  }
  if(!draw(node))return;
  if(!drag){
   rail.style.opacity=String(Math.min(1,speed/1.3));rail.classList.add('moving');fade();
  }
 },{capture:true,passive:true});
 thumb.onpointerdown=e=>{
  e.preventDefault();thumb.setPointerCapture(e.pointerId);clearTimeout(timer);
  drag={id:e.pointerId,y:e.clientY,top:current.scrollTop};
 };
 thumb.onpointermove=e=>{
  if(drag?.id===e.pointerId)current.scrollTop=drag.top+(e.clientY-drag.y)/scale;
 };
 thumb.onlostpointercapture=()=>{drag=null;fade();};
 new MutationObserver(()=>{hide();current=null;}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open','data-main-view']});
 window.addEventListener('resize',hide);
})();
