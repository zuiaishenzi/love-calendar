let photoScale=1,photoX=0,photoY=0;
const photoPointers=new Map();let photoGesture=null,photoTap=null,photoCanClose=false;
function paintPhotoView(){
 const image=$('#photo-viewer-image'),stage=$('#photo-viewer-stage');
 const limitX=Math.max(0,(image.clientWidth*photoScale-stage.clientWidth)/2),limitY=Math.max(0,(image.clientHeight*photoScale-stage.clientHeight)/2);
 photoX=Math.max(-limitX,Math.min(limitX,photoX));photoY=Math.max(-limitY,Math.min(limitY,photoY));
 image.style.transform=`translate(${photoX}px,${photoY}px) scale(${photoScale})`;
}
function zoomPhotoView(value){photoScale=Math.max(1,Math.min(5,value));paintPhotoView();}
function resetPhotoView(){photoScale=1;photoX=photoY=0;photoPointers.clear();photoGesture=null;photoTap=null;photoCanClose=false;paintPhotoView();}
function startPhotoGesture(){
 const points=[...photoPointers.values()];
 photoGesture=points.length>1?{kind:'pinch',distance:Math.hypot(points[1].x-points[0].x,points[1].y-points[0].y),cx:(points[0].x+points[1].x)/2,cy:(points[0].y+points[1].y)/2,scale:photoScale,x:photoX,y:photoY}:points.length?{kind:'pan',cx:points[0].x,cy:points[0].y,x:photoX,y:photoY}:null;
}
const photoStage=$('#photo-viewer-stage');
photoStage.addEventListener('pointerdown',event=>{if(event.button!==0)return;event.preventDefault();photoCanClose=false;photoStage.setPointerCapture(event.pointerId);photoPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});startPhotoGesture();photoTap=photoPointers.size===1?{x:event.clientX,y:event.clientY,time:Date.now()}:null;});
photoStage.addEventListener('pointermove',event=>{
 if(!photoPointers.has(event.pointerId)||!photoGesture)return;event.preventDefault();photoPointers.set(event.pointerId,{x:event.clientX,y:event.clientY});const points=[...photoPointers.values()],g=photoGesture;
 if(g.kind==='pinch'&&points.length>1&&g.distance>0){photoScale=Math.max(1,Math.min(5,g.scale*Math.hypot(points[1].x-points[0].x,points[1].y-points[0].y)/g.distance));const ratio=photoScale/g.scale;
  photoX=(points[0].x+points[1].x)/2-innerWidth/2-(g.cx-innerWidth/2-g.x)*ratio;
  photoY=(points[0].y+points[1].y)/2-innerHeight/2-(g.cy-innerHeight/2-g.y)*ratio;}
 else if(g.kind==='pan'&&photoScale>1){photoX=g.x+points[0].x-g.cx;photoY=g.y+points[0].y-g.cy;}
 if(photoTap&&Math.hypot(event.clientX-photoTap.x,event.clientY-photoTap.y)>10)photoTap=null;
 paintPhotoView();
});
const endPhotoPointer=event=>{
 if(!photoPointers.has(event.pointerId))return;
 photoCanClose=event.type==='pointerup'&&!!photoTap&&Date.now()-photoTap.time<350&&Math.hypot(event.clientX-photoTap.x,event.clientY-photoTap.y)<=10;
 photoTap=null;photoPointers.delete(event.pointerId);startPhotoGesture();
};
for(const name of ['pointerup','pointercancel','lostpointercapture'])photoStage.addEventListener(name,endPhotoPointer);
// Wait for click so a tap cannot activate the page underneath. Keyboard clicks have detail 0.
photoStage.addEventListener('click',event=>{
 if(photoCanClose||event.detail===0)$('#photo-viewer').close();
 photoCanClose=false;
});
photoStage.addEventListener('wheel',event=>{event.preventDefault();zoomPhotoView(photoScale*(event.deltaY<0?1.15:1/1.15));},{passive:false});
$('#photo-viewer-image').addEventListener('load',paintPhotoView);
$('#photo-viewer').addEventListener('close',resetPhotoView);
window.addEventListener('resize',()=>{if($('#photo-viewer').open)paintPhotoView();});
