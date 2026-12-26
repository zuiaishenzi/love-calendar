function speechWav(samples){
 const bytes=new ArrayBuffer(44+samples.length*2),view=new DataView(bytes);
 const word=(offset,text)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
 word(0,'RIFF');view.setUint32(4,bytes.byteLength-8,true);word(8,'WAVE');word(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,samples.length*2,true);
 for(let i=0;i<samples.length;i++){const value=Math.max(-1,Math.min(1,samples[i]));view.setInt16(44+i*2,value<0?Math.round(value*32768):Math.round(value*32767),true);}
 return new Blob([bytes],{type:'audio/wav'});
}
async function speechAudio(blob){
 if(blob.size>5*1024*1024)throw Error('语音不能超过5MB');
 const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio||!window.OfflineAudioContext)throw Error('当前浏览器不支持语音转换，请更新浏览器或系统 WebView');
 const context=new Audio();let decoded;try{decoded=await context.decodeAudioData(await blob.arrayBuffer());}catch{throw Error('无法读取此语音，请检查音频格式或更新浏览器');}finally{await context.close();}
 if(!Number.isFinite(decoded.duration)||decoded.duration<=0||decoded.duration>120)throw Error('语音转文字支持2分钟以内的录音');
 const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000),source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();const rendered=await offline.startRendering();return speechWav(rendered.getChannelData(0));
}
