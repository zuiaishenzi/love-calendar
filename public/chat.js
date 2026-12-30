let chatOwner=null,chatTimer=null,chatBusy=false,chatRows=[],chatSending=false,chatGeneration=0,chatRenderKey='';
let voiceStream=null,voiceRecorder=null,voiceBlob=null,voiceUrl=null,voiceTimer=null,voiceSeconds=0,recordGeneration=0,voiceStarting=false;
let chatMembers=[],chatSelecting=false,chatSelected=new Set(),chatSavingMemory=false;
let chatSyncSince=0,chatLoadedLatest=0;
let chatReadThrough=0,chatUnreadTotal=0,chatReadSeen=new Set(),chatUnreadDismissedThrough=0,chatReadFrame=null,chatReadSaving=false,chatReadReady=false;
let chatPeerOnline=false,chatPending=null;
function updateChatPresence(online){chatPeerOnline=online;const badge=$('#chat-peer-status');badge.textContent=online?'在线':'离开';badge.classList.toggle('online',online);}
function chatSelection(){const readonly=Boolean(currentUser?.lifecycle?.readonly);$('#chat-selection-bar').hidden=!chatSelecting;$('#chat-selection-cancel').disabled=chatSavingMemory;$('#chat-selection-count').textContent=`已选 ${chatSelected.size} 条`;$('#chat-to-memory').disabled=readonly||chatSavingMemory||!chatSelected.size;$('#chat-to-memory').textContent=chatSavingMemory?'正在收藏…':'存入今日回忆';}
let chatContextRow=null,chatContextScrollTop=0,chatPressTimer=null,chatPressStart=null,chatLongPressed=false;
function closeChatMenu(){clearTimeout(chatPressTimer);$('#chat-context-menu').hidden=true;chatContextRow=null;}
function openChatMenu(row,x,y,host=$('#chat-dialog')){if(row.retracted_at)return;chatContextRow=row;chatContextScrollTop=$('#chat-messages').scrollTop;$('#chat-context-save-sticker').hidden=row.kind!=='image';$('#chat-context-save-sticker').disabled=Boolean(currentUser?.lifecycle?.readonly);$('#chat-context-transcribe').hidden=row.kind!=='audio';$('#chat-context-transcribe').disabled=Boolean(currentUser?.lifecycle?.readonly);if(typeof configureSpeechMenu==='function')configureSpeechMenu(row);const menu=$('#chat-context-menu');host.append(menu);const bounds=host.getBoundingClientRect();menu.hidden=false;$('#chat-context-copy').hidden=row.kind!=='text';const download=$('#chat-context-download');download.hidden=row.kind!=='audio';download.href='/api/chat/media/'+row.id+'?download=1';$('#chat-context-select').hidden=host.id==='chat-history-dialog';$('#chat-context-retract').hidden=row.sender!==chatOwner;$('#chat-context-retract').disabled=Boolean(currentUser?.lifecycle?.readonly);$('#chat-context-select').disabled=Boolean(currentUser?.lifecycle?.readonly);menu.style.left=Math.max(8,Math.min(x-bounds.left,bounds.width-menu.offsetWidth-8))+'px';menu.style.top=(host.scrollTop+Math.max(8,Math.min(y-bounds.top,bounds.height-menu.offsetHeight-8)))+'px';(row.kind==='text'?$('#chat-context-copy'):row.kind==='audio'?download:row.kind==='image'?$('#chat-context-save-sticker'):$('#chat-context-select')).focus({preventScroll:true});}
$('#chat-context-download').onclick=()=>closeChatMenu();
$('#chat-context-select').onclick=()=>{const row=chatContextRow;if(!row)return;closeChatMenu();chatSelecting=true;chatSelected.add(row.id);renderChat();};
$('#chat-context-copy').onclick=async()=>{const text=chatContextRow?.text;if(text===undefined)return;closeChatMenu();try{await copyChatText(text);}catch{chatStatus('复制失败，请重试');}};
$('#chat-context-retract').onclick=async()=>{const row=chatContextRow;if(!row||row.sender!==chatOwner)return;closeChatMenu();const owner=chatOwner;try{await api('/api/chat/messages/'+row.id+'/retract','POST',{});if(owner===chatOwner){chatSelected.delete(row.id);await syncChat();if($('#chat-history-dialog').open)await searchChatHistory();}}catch(e){if(owner===chatOwner)chatStatus(e.message);}};
$('#chat-dialog').addEventListener('click',e=>{if(!e.target.closest('#chat-context-menu'))closeChatMenu();});
$('#chat-dialog').addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#chat-context-menu').hidden){e.preventDefault();e.stopPropagation();closeChatMenu();}});
$('#chat-messages').addEventListener('scroll',()=>{if(chatContextRow&&Math.abs($('#chat-messages').scrollTop-chatContextScrollTop)>1)closeChatMenu();});
function chatMessageMenu(card,row){
 card.tabIndex=0;card.addEventListener('contextmenu',e=>{if(row.retracted_at)return;e.preventDefault();openChatMenu(row,e.clientX,e.clientY,card.closest?.('dialog')||$('#chat-dialog'));});
 card.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey){e.preventDefault();const bounds=card.getBoundingClientRect();openChatMenu(row,bounds.left+20,bounds.top+20,card.closest?.('dialog')||$('#chat-dialog'));}});
 card.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'||e.target.closest('audio,input')||row.retracted_at)return;clearTimeout(chatPressTimer);chatLongPressed=false;chatPressStart={x:e.clientX,y:e.clientY};chatPressTimer=setTimeout(()=>{chatLongPressed=true;openChatMenu(row,e.clientX,e.clientY,card.closest?.('dialog')||$('#chat-dialog'));},500);});
 card.addEventListener('pointermove',e=>{if(chatPressStart&&Math.hypot(e.clientX-chatPressStart.x,e.clientY-chatPressStart.y)>10)clearTimeout(chatPressTimer);});
 for(const type of ['pointerup','pointercancel','pointerleave'])card.addEventListener(type,()=>{clearTimeout(chatPressTimer);chatPressStart=null;});
 card.addEventListener('click',e=>{if(chatLongPressed){e.preventDefault();e.stopPropagation();chatLongPressed=false;}},true);
}
function chatHeader(){const peer=chatMembers.find(m=>m.id!==chatOwner),host=$('#chat-peer-avatar');$('#chat-title').textContent=peer?.name||'等待对方加入';if(peer)drawAvatar(host,peer);else{host.replaceChildren();delete host.dataset.avatar;}}
let chatStatusTimer=null;
const chatStatus=text=>{clearTimeout(chatStatusTimer);const notice=$('#chat-status');notice.textContent=text;if(text)chatStatusTimer=setTimeout(()=>{notice.textContent='';},6000);};
function releaseRecording(){if(typeof nativeVoiceActive!=='undefined'&&nativeVoiceActive){$('#chat-native-cancel').click();resetNativeVoiceUI();}recordGeneration++;clearInterval(voiceTimer);if(voiceRecorder){voiceRecorder.onstop=null;voiceRecorder.ondataavailable=null;voiceRecorder.onerror=null;if(voiceRecorder.state!=='inactive')voiceRecorder.stop();}voiceRecorder=null;voiceStream?.getTracks().forEach(t=>t.stop());voiceStream=null;voiceBlob=null;if(voiceUrl)URL.revokeObjectURL(voiceUrl);voiceUrl=null;$('#chat-record-preview').pause();$('#chat-record-preview').removeAttribute('src');$('#chat-record-preview').hidden=true;$('#chat-record-send').hidden=$('#chat-record-cancel').hidden=true;setVoiceLabel($('#chat-record'));}
function stopChat(){if(typeof stopStickers==='function')stopStickers();leaveChatView();if(typeof closeSpeech==="function")closeSpeech();updateChatPresence(false);$('#chat-history-dialog').close();$('#chat-history-form').reset();showHistoryFilters(false);chatGeneration++;clearTimeout(chatTimer);chatTimer=null;chatBusy=false;chatOwner=null;chatSyncSince=0;chatLoadedLatest=0;chatReadThrough=0;chatUnreadTotal=0;chatReadSeen.clear();chatUnreadDismissedThrough=0;chatReadReady=false;chatReadSaving=false;if(chatReadFrame!==null)cancelAnimationFrame(chatReadFrame);chatReadFrame=null;$('#chat-earlier').hidden=true;chatPending=null;chatMembers=[];chatRows=[];chatRenderKey='';$('#chat-messages').replaceChildren();$('#chat-form').reset();releaseRecording();chatUnreadBadge(0);}
function startChat(){if(chatOwner!==currentUser?.id){stopChat();chatOwner=currentUser?.id;}syncChat();}
function chatSelectableRow(wrap,check){
 const toggle=()=>{if(check.disabled)return;check.checked=!check.checked;check.onchange();};
 wrap.tabIndex=0;
 wrap.addEventListener('click',e=>{if(e.target===check)return;e.preventDefault();e.stopPropagation();if(chatLongPressed){chatLongPressed=false;return;}toggle();},true);
 wrap.addEventListener('keydown',e=>{if(e.target===wrap&&(e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopPropagation();toggle();}});
}
function renderChat(){
 if($('#chat-dialog').hidden)return;

 const readonly=Boolean(currentUser?.lifecycle?.readonly);for(const field of $('#chat-form').elements)field.disabled=readonly||chatSending;
 $('#chat-record').disabled=readonly||chatSending||(voiceStarting&&!voiceHeld);$('#chat-image-input').disabled=readonly||chatSending;$('#chat-stickers').disabled=readonly||chatSending;
 for(const row of chatRows)if(row.retracted_at)chatSelected.delete(row.id);chatSelection();
 const key=chatOwner+':'+chatSelecting+':'+JSON.stringify(chatMembers)+':'+(chatPending?.id||'')+':'+chatRows.map(r=>r.id+'-'+(r.retracted_at||0)+'-'+(r.transcript||'')+'-'+(r.transcript_hidden||0)).join(',');if(key===chatRenderKey){queueChatRead();return;}chatRenderKey=key;chatHeader();
 const list=$('#chat-messages'),bottom=list.scrollHeight-list.scrollTop-list.clientHeight<70,top=list.scrollTop,bounds=list.getBoundingClientRect(),anchor=[...list.querySelectorAll('.chat-row')].find(node=>node.getBoundingClientRect().bottom>bounds.top),anchorId=anchor?.dataset.messageId,anchorTop=anchor?.getBoundingClientRect().top;for(const audio of list.querySelectorAll('audio'))audio.pause();list.replaceChildren();
 let previous=null;
 for(const row of [...chatRows,...(chatPending?[chatPending]:[])]){appendChatTime(list,row.created,previous);previous=row.created;const mine=row.sender===chatOwner,wrap=el('div',undefined,'chat-row'+(mine?' mine':'')),avatar=el('span',undefined,'avatar chat-avatar'),member=chatMembers.find(m=>m.id===row.sender);wrap.dataset.messageId=String(row.id);avatar.setAttribute('aria-label',mine?'我的头像':row.name+'的头像');if(member)drawAvatar(avatar,member);
  if(chatSelecting&&!row.retracted_at){const check=el('input');check.type='checkbox';check.checked=chatSelected.has(row.id);check.disabled=chatSavingMemory;check.setAttribute('aria-label','选择'+row.name+'的'+({text:'文字',image:'图片',audio:'语音'}[row.kind])+'消息');check.onchange=()=>{if(check.checked&&chatSelected.size>=50){check.checked=false;chatStatus('一次最多选择50条消息');return;}if(check.checked)chatSelected.add(row.id);else chatSelected.delete(row.id);wrap.classList.toggle('selected',check.checked);chatSelection();};wrap.append(check);wrap.classList.toggle('selected',check.checked);wrap.classList.add('selectable');chatSelectableRow(wrap,check);}
  const card=el('article',undefined,(row.kind==='audio'&&!row.pending&&!row.retracted_at?'voice-card':'chat-message')+(mine?' mine':''));
  if(row.retracted_at){wrap.classList.add('retracted');card.append(el('p',mine?'你撤回了一条消息':'对方撤回了一条消息','chat-retracted'));wrap.append(card);list.append(wrap);continue;}
  if(row.sticker)card.classList.add('sticker-card');if(!row.pending)chatMessageMenu(card,row);
  if(row.kind==='text')card.append(el('p',row.text,'chat-text'));
  if(row.kind==='image'){const img=el('img');img.src=row.pending?row.preview:'/api/chat/media/'+row.id;img.alt='聊天图片';img.loading='lazy';const button=el('button',undefined,'chat-image');button.type='button';button.setAttribute('aria-label','放大聊天图片');button.append(img);button.onclick=()=>openPhoto(img);card.append(button);}
  if(row.pending&&row.kind==='audio')card.append(el('p','语音 · '+Math.ceil(row.duration||1)+'秒','chat-text'));
  if(!row.pending&&row.kind==='audio'){card.append(voiceMessage('/api/chat/media/'+row.id,row.duration));speechTranscript(card,row);}wrap.append(avatar,card);if(row.pending){const spinner=el('span',undefined,'chat-send-spinner');spinner.setAttribute('role','status');spinner.setAttribute('aria-label','正在发送');wrap.append(spinner);}list.append(wrap);
 }
 if(!chatRows.length&&!chatPending)list.append(el('p','想说的话，随时留给对方。','chat-empty'));
 if(bottom)list.scrollTop=list.scrollHeight;else{const restored=anchorId?list.querySelector('[data-message-id="'+anchorId+'"]'):null;list.scrollTop=restored?list.scrollTop+restored.getBoundingClientRect().top-anchorTop:top;}queueChatRead();
}
function mergeChatReadState(state){
 if(!state)return;chatReadThrough=Math.max(chatReadThrough,state.readThrough||0);chatUnreadTotal=state.count||0;for(const id of chatReadSeen)if(id<=chatReadThrough)chatReadSeen.delete(id);paintChatUnreadBadge();
}
function paintChatUnreadBadge(){const seen=chatRows.filter(row=>row.id>chatReadThrough&&row.sender!==chatOwner&&!row.retracted_at&&chatReadSeen.has(row.id)).length;chatUnreadBadge(Math.max(0,chatUnreadTotal-seen));}
function chatCanRead(){return chatReadReady&&chatOwner&&!$('#chat-dialog').hidden&&!document.hidden&&!document.querySelector('dialog[open],[data-subpage][open]');}
function queueChatRead(){if(chatReadFrame===null)chatReadFrame=requestAnimationFrame(updateChatRead);}
function updateChatRead(){
 chatReadFrame=null;if(!chatCanRead()||!chatRows.length||chatRows.at(-1).id<=chatReadThrough){const button=$('#chat-earlier');if(!button.hidden)button.hidden=true;return;}
 const list=$('#chat-messages'),bounds=list.getBoundingClientRect(),nodes=new Map([...list.querySelectorAll('.chat-row')].map(node=>[Number(node.dataset.messageId),node]));if(list.clientHeight<=0)return;
 for(const row of chatRows){if(row.id<=chatReadThrough||row.sender===chatOwner||row.retracted_at)continue;const rect=nodes.get(row.id)?.getBoundingClientRect();if(rect&&Math.min(rect.bottom,bounds.bottom)-Math.max(rect.top,bounds.top)>=Math.min(rect.height,list.clientHeight)*.5)chatReadSeen.add(row.id);}
 const unread=chatRows.filter(row=>row.id>Math.max(chatReadThrough,chatUnreadDismissedThrough)&&row.sender!==chatOwner&&!row.retracted_at&&!chatReadSeen.has(row.id)),first=nodes.get(unread[0]?.id)?.getBoundingClientRect(),last=nodes.get(unread.at(-1)?.id)?.getBoundingClientRect(),button=$('#chat-earlier');
 button.hidden=!first||!last||last.bottom-first.top<=list.clientHeight;button.textContent='↑ '+unread.length+' 条未读消息';paintChatUnreadBadge();flushChatRead();
}
async function flushChatRead(){
 if(chatReadSaving||!chatCanRead())return;let through=chatReadThrough;for(const row of chatRows){if(row.id<=through)continue;if(row.sender!==chatOwner&&!row.retracted_at&&!chatReadSeen.has(row.id))break;through=row.id;}if(through<=chatReadThrough)return;
 const generation=chatGeneration;chatReadSaving=true;let saved=false;try{const state=await api('/api/chat/read','POST',{through});if(generation!==chatGeneration)return;mergeChatReadState(state);saved=true;}catch{}finally{if(generation===chatGeneration){chatReadSaving=false;if(saved)queueChatRead();}}
}
function jumpToUnreadChat(){
 const row=chatRows.find(row=>row.id>chatReadThrough&&row.sender!==chatOwner&&!row.retracted_at&&!chatReadSeen.has(row.id)),list=$('#chat-messages'),node=row&&list.querySelector('[data-message-id="'+row.id+'"]');if(!node)return;
 chatUnreadDismissedThrough=Math.max(chatUnreadDismissedThrough,...chatRows.map(row=>row.id));$('#chat-earlier').hidden=true;list.scrollTop+=node.getBoundingClientRect().top-list.getBoundingClientRect().top-12;queueChatRead();
}
$('#chat-earlier').onclick=jumpToUnreadChat;
let chatViewportPinned=true,chatViewportListHeight=$('#chat-messages').clientHeight;
function rememberChatBottom(){const list=$('#chat-messages');chatViewportPinned=list.scrollHeight-list.scrollTop-list.clientHeight<24;chatViewportListHeight=list.clientHeight;}
function resizeChatMessages(){const list=$('#chat-messages');if(!$('#chat-dialog').hidden&&list.clientHeight!==chatViewportListHeight&&chatViewportPinned)list.scrollTop=list.scrollHeight;chatViewportListHeight=list.clientHeight;queueChatRead();}
function refreshChatViewport(){const viewport=window.visualViewport;if(viewport&&viewport.scale===1)document.documentElement.style.setProperty('--chat-viewport-height',Math.floor(Math.min(innerHeight,viewport.height))+'px');resizeChatMessages();}
$('#chat-form').elements.text.addEventListener('pointerdown',rememberChatBottom);$('#chat-form').elements.text.addEventListener('focus',rememberChatBottom);
$('#chat-messages').addEventListener('scroll',()=>{if($('#chat-messages').clientHeight===chatViewportListHeight)rememberChatBottom();queueChatRead();},{passive:true});$('#chat-messages').addEventListener('load',()=>{if(chatViewportPinned&&!$('#chat-dialog').hidden)$('#chat-messages').scrollTop=$('#chat-messages').scrollHeight;queueChatRead();},true);
window.addEventListener('resize',refreshChatViewport);window.visualViewport?.addEventListener('resize',refreshChatViewport);refreshChatViewport();
new ResizeObserver(resizeChatMessages).observe($('#chat-messages'));
async function syncChat(){
 clearTimeout(chatTimer);if(!chatOwner||chatBusy||document.hidden)return;chatBusy=true;const generation=chatGeneration;
 try{
  if(!$('#chat-dialog').hidden){const data=await api('/api/chat/messages?since='+chatSyncSince);if(generation!==chatGeneration)return;chatMembers=data.members;const byId=new Map(chatRows.map(r=>[r.id,r]));for(const row of data.messages)byId.set(row.id,row);for(const retracted of data.retractions||[]){const row=byId.get(retracted.id);if(row)byId.set(row.id,{...row,text:'',mime:null,retracted_at:retracted.retracted_at});}
   let oldest=data.messages[0]?.id;let more=data.more;
   while(data.unread?.count&&more&&oldest>data.unread.readThrough&&oldest>chatLoadedLatest){const earlier=await api('/api/chat/messages?before='+oldest);if(generation!==chatGeneration||$('#chat-dialog').hidden)return;for(const row of earlier.messages)byId.set(row.id,row);const next=earlier.messages[0]?.id;if(!next||next>=oldest)break;oldest=next;more=earlier.more;}
   chatSyncSince=data.revision;chatRows=[...byId.values()].sort((a,b)=>a.id-b.id);chatLoadedLatest=Math.max(chatLoadedLatest,data.messages.at(-1)?.id||0);mergeChatReadState(data.unread);chatReadReady=true;renderChat();

  }else{const unread=await api('/api/chat/unread');if(generation===chatGeneration)mergeChatReadState(unread);}
 }catch(e){if(generation===chatGeneration)chatStatus(e.message);}finally{if(generation===chatGeneration){chatBusy=false;if(chatOwner&&!document.hidden)chatTimer=setTimeout(syncChat,!$('#chat-dialog').hidden?4000:15000);}}
}
window.addEventListener('chat-update',()=>syncChat());
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(chatTimer);else if(chatOwner)syncChat();});
function openChatView(){chatGeneration++;chatBusy=false;clearTimeout(chatTimer);closeChatMenu();chatSelecting=false;chatSelected.clear();chatSelection();chatHeader();chatStatus('');const list=$('#chat-messages');list.scrollTop=list.scrollHeight;chatViewportPinned=true;renderChat();list.scrollTop=list.scrollHeight;return syncChat();}
$('#chat-open').onclick=()=>switchView('chat');
$('#chat-selection-cancel').onclick=()=>{chatSelecting=false;chatSelected.clear();renderChat();};
$('#chat-to-memory').onclick=async()=>{if(chatSavingMemory||!chatSelected.size)return;chatSavingMemory=true;chatSelection();const owner=chatOwner;try{const result=await api('/api/chat/memory','POST',{ids:[...chatSelected]});if(owner!==chatOwner)return;chatSelected.clear();chatSelecting=false;renderChat();await load();}catch(e){if(owner===chatOwner)chatStatus(e.message);}finally{chatSavingMemory=false;if(owner===chatOwner)chatSelection();}};
function leaveChatView(){if(typeof closeStickerDialogs==='function')closeStickerDialogs();chatStatus('');$('#chat-earlier').hidden=true;if(chatReadFrame!==null)cancelAnimationFrame(chatReadFrame);chatReadFrame=null;chatReadSaving=false;chatGeneration++;chatBusy=false;clearTimeout(chatTimer);if(chatOwner)chatTimer=setTimeout(syncChat,15000);if(typeof voiceHoldTimer!=='undefined'){clearTimeout(voiceHoldTimer);voiceHold=null;voiceHeld=false;voiceHoldAction='cancel';$('#chat-hold-actions').hidden=true;if(nativeVoiceBuild>=10806&&nativeVoicePending&&!nativeVoiceActive)nativeVoiceCommand('cancel');}closeChatMenu();releaseRecording();for(const audio of $('#chat-messages').querySelectorAll('audio'))audio.pause();if(chatOwner&&chatRows.length>50){$('#chat-messages').replaceChildren();chatRenderKey='';}$('#chat-history-dialog').close();chatSelecting=false;chatSelected.clear();chatSelection();}

const chatBase64=blob=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(Error('附件读取失败'));reader.readAsDataURL(blob);});
async function sendChat(input){if(chatSending)return false;const owner=chatOwner;chatSending=true;const {data,preview,...message}=input;chatPending={...message,preview,id:'pending',sender:owner,name:'我',created:Date.now(),pending:true};renderChat();chatStatus('');try{const result=await api('/api/chat/messages','POST',{...message,data});if(owner!==chatOwner)return false;chatPending=null;if(!chatRows.some(row=>row.id===result.id))chatRows.push({...message,id:result.id,sender:owner,name:'我',created:Date.now()});chatRenderKey='';renderChat();await syncChat();return true;}catch(e){if(owner===chatOwner)chatStatus(e.message);return false;}finally{chatPending=null;chatSending=false;if(chatOwner)renderChat();}}

$('#chat-form').onsubmit=async e=>{e.preventDefault();const input=e.target.elements.text;if(await sendChat({kind:'text',text:input.value}))input.value='';};
$('#chat-image-input').onchange=async e=>{const file=e.target.files[0];if(!file)return;let preview;try{if(file.size>20*1024*1024)throw Error('图片不能超过20MB');preview=URL.createObjectURL(file);await sendChat({kind:'image',data:await chatBase64(file),preview});}catch(error){chatStatus(error.message);}finally{if(preview)URL.revokeObjectURL(preview);e.target.value='';}};
async function microphone(){if(!navigator.mediaDevices?.getUserMedia)throw Error('语音需要 HTTPS 或 localhost，以及支持麦克风的浏览器');try{try{return await navigator.mediaDevices.getUserMedia({audio:true});}catch(error){if(error.name!=='NotReadableError'&&error.name!=='AbortError')throw error;await new Promise(resolve=>setTimeout(resolve,350));return await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});}}catch(error){const messages={NotAllowedError:'麦克风访问被拒绝；若已授权，请检查手机的全局麦克风开关，并重新打开 App 后重试。',NotReadableError:'麦克风启动失败，请重新点击录制；若仍失败，请关闭并重新打开 App 后重试。',NotFoundError:'未找到可用的麦克风，请检查设备。',SecurityError:'当前页面无法访问麦克风，请检查 HTTPS 和系统 WebView。',AbortError:'录音启动被中断，请重新点击录制。'};throw Error(messages[error.name]||'麦克风启动失败（'+(error.name||'未知错误')+'），请重试。');}}
async function startWebVoice(){
 if(voiceStarting)return;
 if(voiceRecorder?.state==='recording'){voiceRecorder.stop();return;}
 const owner=chatOwner;releaseRecording();for(const audio of document.querySelectorAll('audio'))audio.pause();const generation=recordGeneration;voiceStarting=true;$('#chat-record').disabled=!voiceHeld;$('#chat-record').textContent='准备';
 try{
  if(!window.MediaRecorder)throw Error('当前浏览器不支持录音');const stream=await microphone();if(owner!==chatOwner||generation!==recordGeneration||$('#chat-dialog').hidden){stream.getTracks().forEach(t=>t.stop());return;}voiceStream=stream;
  const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));voiceRecorder=new MediaRecorder(stream,mime?{mimeType:mime}:{});const recorder=voiceRecorder;const parts=[];let size=0;
  voiceRecorder.ondataavailable=e=>{if(e.data.size){parts.push(e.data);size+=e.data.size;if(size>5*1024*1024&&voiceRecorder?.state==='recording')voiceRecorder.stop();}};
  recorder.onerror=()=>{if(generation!==recordGeneration)return;releaseRecording();chatStatus('录音被中断，请重新录制');};
  recorder.onstop=()=>{stream.getTracks().forEach(t=>t.stop());if(owner!==chatOwner||generation!==recordGeneration||voiceRecorder!==recorder||$('#chat-dialog').hidden)return;clearInterval(voiceTimer);voiceStream=null;voiceBlob=new Blob(parts,{type:recorder.mimeType});voiceRecorder=null;setVoiceLabel($('#chat-record'));if(voiceBlob.size>5*1024*1024){releaseRecording();chatStatus('录音超过5MB，请重新录制');return;}voiceUrl=URL.createObjectURL(voiceBlob);$('#chat-record-preview').src=voiceUrl;$('#chat-record-preview').hidden=false;$('#chat-record-send').hidden=$('#chat-record-cancel').hidden=false;completeHeldVoice();};
  voiceRecorder.start(1000);voiceSeconds=0;setVoiceLabel($('#chat-record'),0);voiceTimer=setInterval(()=>{voiceSeconds++;setVoiceLabel($('#chat-record'),voiceSeconds);if(voiceSeconds>=120&&voiceRecorder?.state==='recording')voiceRecorder.stop();},1000);
 }catch(e){voiceHeld=false;$('#chat-hold-actions').hidden=true;releaseRecording();chatStatus(e.message);}
 finally{voiceStarting=false;$('#chat-record').disabled=Boolean(currentUser?.lifecycle?.readonly)||chatSending;}
}
$('#chat-record').onclick=startWebVoice;
$('#chat-record-cancel').onclick=releaseRecording;
$('#chat-record-send').onclick=async()=>{if(voiceBlob&&await sendChat({kind:'audio',data:await chatBase64(voiceBlob),duration:Math.max(1,voiceSeconds)}))releaseRecording();};
let chatHistoryRequest=0,chatHistoryCursor=null,chatHistoryQuery='',chatHistoryLoading=false,chatHistoryLastDay=null;
const historyDay=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'});
const historyTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'});
function historyText(text,keyword){
 const line=el('p',undefined,'chat-text');
 if(!keyword){line.textContent=text;return line;}
 const pattern=new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi');
 let start=0;
 for(const match of text.matchAll(pattern)){
  line.append(text.slice(start,match.index),el('mark',match[0]));
  start=match.index+match[0].length;
 }
 line.append(text.slice(start));return line;
}
function showHistoryFilters(open){
 $('#history-options').hidden=!open;
 const toggle=$('#history-toggle'),fields=$('#chat-history-form').elements;
 toggle.setAttribute('aria-expanded',String(open));
 toggle.textContent=open?'收起':fields.from.value||fields.to.value||fields.kind.value?'已筛选':'筛选';
}
$('#history-toggle').onclick=()=>showHistoryFilters($('#history-options').hidden);
async function searchChatHistory(append=false){
 if(append&&chatHistoryLoading)return;
 const request=++chatHistoryRequest,owner=chatOwner,params=new URLSearchParams(append?chatHistoryQuery:new FormData($('#chat-history-form')));
 if(!append){showHistoryFilters(false);chatHistoryQuery=params.toString();chatHistoryCursor=null;$('#chat-history-panel').scrollTop=0;$('#chat-history-results').replaceChildren();}
 if(append&&chatHistoryCursor)params.set('before',chatHistoryCursor);
 chatHistoryLoading=true;$('#chat-history-more').disabled=true;$('#chat-history-status').textContent='正在查找…';
 try{const data=await api('/api/chat/history?'+params);if(request!==chatHistoryRequest||owner!==chatOwner||!$('#chat-history-dialog').open)return;
  const list=$('#chat-history-results'),keyword=params.get('q')?.trim();
  let previous=append?chatHistoryLastDay:null;
  for(const row of data.messages){
   const day=historyDay.format(row.created);
   if(day!==previous)list.append(el('h3',day,'chat-time-divider'));
   previous=day;
   const card=el('article',undefined,'chat-history-entry'),meta=el('small',row.sender===chatOwner?'我':row.name);
   meta.append(el('time',historyTime.format(row.created)));card.append(meta);
   if(row.kind==='text')card.append(historyText(row.text,keyword));
   if(row.kind==='image'){const img=el('img');img.src='/api/chat/media/'+row.id;img.alt='历史聊天图片';img.loading='lazy';const button=el('button',undefined,'chat-image');button.type='button';button.setAttribute('aria-label','放大历史聊天图片');button.append(img);button.onclick=()=>openPhoto(img);card.append(button);}
   if(row.kind==='audio'){card.append(voiceMessage('/api/chat/media/'+row.id,row.duration));speechTranscript(card,row);}chatMessageMenu(card,row);list.append(card);
  }
  chatHistoryLastDay=previous;chatHistoryCursor=data.messages.at(-1)?.id||null;$('#chat-history-more').hidden=!data.more;
  const count=list.querySelectorAll('.chat-history-entry').length;
  $('#chat-history-status').textContent=count?'已显示 '+count+' 条记录'+(data.more?'，可继续加载':''):'';
  if(!count)list.append(emptyState('没有找到聊天记录','试试其他关键词，或展开筛选重置条件。'));
 }catch(e){if(request===chatHistoryRequest&&owner===chatOwner){$('#chat-history-status').textContent=e.message;$('#chat-history-more').hidden=!append;}}finally{if(request===chatHistoryRequest){chatHistoryLoading=false;$('#chat-history-more').disabled=false;}}
}
$('#chat-history-open').onclick=async()=>{try{closeChatMenu();$('#chat-history-dialog').openPage();await searchChatHistory();}catch(e){chatStatus('历史记录打开失败：'+e.message);}};
$('#chat-history-close').onclick=()=>$('#chat-history-dialog').close();
$('#chat-history-form').onsubmit=e=>{e.preventDefault();searchChatHistory();};
$('#chat-history-reset').onclick=()=>{$('#chat-history-form').reset();searchChatHistory();};
$('#chat-history-more').onclick=()=>searchChatHistory(true);
$('#chat-history-dialog').addEventListener('click',e=>{if(!e.target.closest('#chat-context-menu'))closeChatMenu();});
$('#chat-history-dialog').addEventListener('close',()=>{closeChatMenu();$('#chat-dialog').append($('#chat-context-menu'));chatHistoryRequest++;chatHistoryLoading=false;for(const audio of $('#chat-history-results').querySelectorAll('audio'))audio.pause();$('#chat-history-results').replaceChildren();});
window.addEventListener('pagehide',releaseRecording);
document.addEventListener('visibilitychange',()=>{if(document.hidden){voiceHoldAction='cancel';voiceHeld=false;clearTimeout(voiceHoldTimer);voiceHold=null;$('#chat-hold-actions').hidden=true;if(voiceStarting||voiceRecorder)releaseRecording();}});

function chatUnreadBadge(count){const badge=$('#chat-unread-badge');badge.hidden=count===0;badge.textContent=count>99?'99+':String(count);$('#chat-open').setAttribute('aria-label',count?'聊天，'+count+'条未读消息':'聊天');}

// Harmony implements the Android 10806 voice protocol from its first build.
const nativeVoiceBuild=navigator.userAgent.includes('OurDaysHarmony/')?10806:Number(/OurDaysAndroid\/(\d+)/.exec(navigator.userAgent)?.[1]||0);
function setVoiceLabel(button,seconds=null){
 const recording=seconds!==null;
 button.classList.toggle('recording',recording);
 button.textContent=recording?String(seconds).padStart(2,'0')+' s':'录音';
 button.ariaLabel=recording?'录音中，'+seconds+'秒，'+(voiceHeld?'松开发送':'点击结束'):'录音';
}
if(nativeVoiceBuild>=10804){$('#chat-native-record').hidden=false;setVoiceLabel($('#chat-native-record'));$('#chat-record').hidden=true;}
let nativeVoiceOwner=null,nativeVoiceGeneration=null,nativeVoiceActive=false,nativeVoicePending=false,nativeVoiceTimer=null;
function resetNativeVoiceUI(){nativeVoiceActive=false;nativeVoicePending=false;clearInterval(nativeVoiceTimer);nativeVoiceTimer=null;setVoiceLabel($('#chat-native-record'));$('#chat-native-cancel').hidden=true;}
$('#chat-native-cancel').onclick=event=>{event.preventDefault();voiceHoldAction='cancel';voiceHeld=false;resetNativeVoiceUI();nativeVoiceCommand('cancel');};
$('#chat-native-record').onclick=event=>{event.preventDefault();if(nativeVoiceActive){nativeVoiceCommand('finish');return;}if(!chatOwner||voiceStarting||voiceRecorder?.state==='recording'||currentUser?.lifecycle?.readonly||chatSending)return;releaseRecording();for(const audio of document.querySelectorAll('audio'))audio.pause();nativeVoiceOwner=chatOwner;nativeVoiceGeneration=recordGeneration;nativeVoiceCommand('record');};
window.addEventListener('native-voice-result',event=>{const input=event.detail;if(!input||chatOwner!==nativeVoiceOwner||nativeVoiceGeneration!==recordGeneration||$('#chat-dialog').hidden)return;if(input.recording){nativeVoiceActive=true;voiceSeconds=0;setVoiceLabel($('#chat-native-record'),0);$('#chat-native-cancel').hidden=voiceHeld;nativeVoiceTimer=setInterval(()=>{voiceSeconds++;setVoiceLabel($('#chat-native-record'),voiceSeconds);},1000);if(voiceHoldReleased)finishHeldVoice();return;}resetNativeVoiceUI();if(input.cancelled){voiceHeld=false;$('#chat-hold-actions').hidden=true;return;}if(input.error){voiceHeld=false;$('#chat-hold-actions').hidden=true;chatStatus(input.error);return;}try{const bytes=Uint8Array.from(atob(input.data),char=>char.charCodeAt(0));if(bytes.length>5*1024*1024)throw Error('录音超过5MB');voiceBlob=new Blob([bytes],{type:'audio/mp4'});voiceSeconds=input.duration;voiceUrl=URL.createObjectURL(voiceBlob);$('#chat-record-preview').src=voiceUrl;$('#chat-record-preview').hidden=false;$('#chat-record-send').hidden=$('#chat-record-cancel').hidden=false;completeHeldVoice();}catch{chatStatus('无法读取 App 录音，请重试');}});

let voiceHold=null,voiceHoldReleased=false,voiceHoldAction='send',voiceHoldTimer=null,voiceHeld=false;
function nativeVoiceCommand(action){if(action==='record')nativeVoicePending=true;else if(action==='cancel')nativeVoicePending=false;window.location.href='/app/'+action+'-voice';}
function finishHeldVoice(){if(voiceHoldAction==='cancel'){if(nativeVoiceBuild>=10806)nativeVoiceCommand('cancel');else releaseRecording();voiceHeld=false;return;}if(nativeVoiceBuild>=10806)nativeVoiceCommand('finish');else if(voiceRecorder?.state==='recording')voiceRecorder.stop();}
async function completeHeldVoice(){if(!voiceHeld)return;voiceHeld=false;const action=voiceHoldAction,owner=chatOwner,generation=recordGeneration,blob=voiceBlob,seconds=voiceSeconds;if(!blob)return;if(action==='cancel'){releaseRecording();return;}if(action==='text'){try{const text=await transcribeVoiceDraft(blob);if(owner!==chatOwner||generation!==recordGeneration||$('#chat-dialog').hidden)return;$('#chat-form').elements.text.value=text;releaseRecording();chatStatus('');$('#chat-form').elements.text.focus();}catch(error){if(owner===chatOwner&&generation===recordGeneration)chatStatus(error.message+'，录音已保留，可试听或发送');}return;}if(await sendChat({kind:'audio',data:await chatBase64(blob),duration:Math.max(1,seconds)}))releaseRecording();}
function setupHoldVoice(button,native){button.textContent='录音';button.title='按住录音，松开发送';button.draggable=false;button.style.touchAction='none';button.style.webkitUserDrag='none';button.oncontextmenu=event=>event.preventDefault();button.onclick=event=>event.preventDefault();button.addEventListener('dragstart',event=>event.preventDefault());
 button.addEventListener('pointerdown',event=>{if(event.button!==0||voiceHold||voiceStarting||chatSending||currentUser?.lifecycle?.readonly)return;event.preventDefault();voiceHold=event.pointerId;voiceHoldReleased=false;voiceHoldAction='send';for(const item of $('#chat-hold-actions').children)item.classList.toggle('active',false);button.setPointerCapture(event.pointerId);voiceHoldTimer=setTimeout(async()=>{voiceHeld=true;$('#chat-hold-actions').hidden=false;if(native){releaseRecording();nativeVoiceOwner=chatOwner;nativeVoiceGeneration=recordGeneration;for(const audio of document.querySelectorAll('audio'))audio.pause();nativeVoiceCommand('record');}else{await startWebVoice();if(voiceHoldReleased&&voiceRecorder)finishHeldVoice();}},250);});
 button.addEventListener('pointermove',event=>{if(voiceHold!==event.pointerId)return;const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-action]');voiceHoldAction=target?.dataset.action||'send';for(const item of $('#chat-hold-actions').children)item.classList.toggle('active',item===target);});
 const end=event=>{if(voiceHold!==event.pointerId)return;if(event.type==='pointerup'&&Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)){const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-action]');voiceHoldAction=target?.dataset.action||'send';}clearTimeout(voiceHoldTimer);voiceHold=null;voiceHoldReleased=true;$('#chat-hold-actions').hidden=true;if(event.type==='pointercancel')voiceHoldAction='cancel';if(voiceHeld&&(nativeVoiceActive||voiceRecorder?.state==='recording'||voiceHoldAction==='cancel'))finishHeldVoice();};button.addEventListener('pointerup',end);button.addEventListener('pointercancel',end);
}
if(matchMedia('(pointer: coarse)').matches){if(nativeVoiceBuild>=10806)setupHoldVoice($('#chat-native-record'),true);else if(!nativeVoiceBuild)setupHoldVoice($('#chat-record'),false);}

async function copyChatText(text){
 // Legacy WebView copy runs synchronously within the user's click gesture.
 const legacy=()=>{
  const field=document.createElement('textarea'),active=document.activeElement;
  field.value=text;field.setAttribute('readonly','');field.style.cssText='position:fixed;left:0;top:0;opacity:0;font-size:16px';document.body.append(field);
  try{field.focus();field.select();field.setSelectionRange(0,text.length);return document.execCommand('copy');}
  finally{field.remove();active?.focus?.({preventScroll:true});}
 };
 if(/OurDays(?:Android|Harmony)\//.test(navigator.userAgent)&&legacy())return;
 try{await navigator.clipboard.writeText(text);}catch(error){if(!legacy())throw error;}
}
