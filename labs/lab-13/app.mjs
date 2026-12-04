import {RATE,F0,F1,PALETTE,textWave,decodeText,wavBytes,ImageReceiver,imagePackets,preset,clueWave,spectrum,ModemInput} from './codec.mjs?v=1a14525487d5';
const $=id=>document.getElementById(id);
let context,workletReady=false,stream,node,input,mode=null,chunks=[],sampleCount=0,timeout,player;
let engine,enginePromise,rxInstance=null,recordingRate=RATE,processing=false;
let lastText,lastTextSamples,lastTextRate,textBackground,lastImageSamples,lastImageRate;
let byteBackground,byteIndex=-1;
let stegoSamples,stegoRate;
let size=16,pixels=new Uint8Array(size*size),color=1,cursor=0,received=null,imageRx=new ImageReceiver(),lastTransfer=null;
let captureGeneration=0;
const status=(text,error=false)=>{$('global-status').textContent=text;$('global-status').classList.toggle('error',error);};
const guarded=fn=>async e=>{try{await fn(e);}catch(err){console.error(err);status(err.message||String(err),true);}};
function bind(id,fn){$(id).addEventListener('click',guarded(fn));}
async function audio(){
  if(!context){try{context=new AudioContext({sampleRate:RATE});}catch{context=new AudioContext();}}
  await context.resume();return context;
}
function join(parts){const out=new Float32Array(parts.reduce((s,p)=>s+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}
function download(bytes,name,type){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([bytes],{type}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function saveWave(samples,rate,name){download(wavBytes(samples,rate),name,'audio/wav');}
async function play(samples,rate){
  const ctx=await audio();if(player){player.onended=null;player.stop();player=null;}
  const buffer=ctx.createBuffer(1,samples.length,rate);buffer.copyToChannel(samples,0);
  const source=ctx.createBufferSource();source.buffer=buffer;source.connect(ctx.destination);player=source;
  status(`Playing ${(samples.length/rate).toFixed(1)} seconds. The receiver should already be listening.`);
  source.onended=()=>{if(player===source)player=null;source.disconnect();status('Transmission finished.');};source.start();
}
function stopPlayer(){if(player){player.onended=null;player.stop();player.disconnect();player=null;}}
function freeRx(){if(rxInstance!==null&&engine){engine.free(rxInstance);rxInstance=null;}}
function stopCapture(){
  clearTimeout(timeout);if(node){node.port.onmessage=null;node.disconnect();node=null;}if(input){input.disconnect();input=null;}if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
  const old=mode;mode=null;captureGeneration++;freeRx();
  $('text-record').disabled=false;$('text-decode').disabled=true;$('image-listen').disabled=!engine;$('image-stop').disabled=true;
  $('stego-record').disabled=false;$('stego-stop').disabled=true;
  return old;
}
function modemInstance(){const p=engine.getDefaultParameters();p.sampleRateInp=RATE;p.sampleRateOut=RATE;return engine.init(p);}
async function loadEngine(){
  if(engine)return engine;
  if(!enginePromise)enginePromise=(async()=>{if(typeof window.ggwave_factory!=='function')throw Error('Image modem could not load. Reload the page and check that all page files loaded.');engine=await window.ggwave_factory({print:()=>{},printErr:()=>{}});return engine;})();
  return enginePromise;
}
async function startCapture(kind){
  if(processing)throw Error('Wait for the current file to finish decoding.');
  stopPlayer();stopCapture();const generation=++captureGeneration,ctx=await audio();
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Microphone access needs an HTTPS page or localhost and a supported browser.');
  if(kind==='image')await loadEngine();
  if(!workletReady){await ctx.audioWorklet.addModule(new URL('./capture-worklet.js?v=306ed3f7d0a7',import.meta.url));workletReady=true;}
  const media=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1}});
  if(generation!==captureGeneration){media.getTracks().forEach(t=>t.stop());return;}
  stream=media;chunks=[];sampleCount=0;mode=kind;recordingRate=ctx.sampleRate;
  const resampler=new ModemInput(ctx.sampleRate);
  if(kind==='image'){imageRx=new ImageReceiver();rxInstance=modemInstance();}
  input=ctx.createMediaStreamSource(stream);node=new AudioWorkletNode(ctx,'dc13-capture');
  node.port.onmessage=e=>{
    if(!mode)return;
    const data=new Float32Array(e.data);chunks.push(data);sampleCount+=data.length;
    let peak=0;for(const v of data)peak=Math.max(peak,Math.abs(v));
    const elapsed=(sampleCount/recordingRate).toFixed(1);
    if(kind==='text')$('text-rx-status').textContent=`Recording ${elapsed} s \u00b7 microphone ${peak>.002?'detects sound':'is quiet'}. After the tones end, select Stop & decode.`;
    if(kind==='stego')$('stego-status').textContent=`Recording ${elapsed} s \u00b7 microphone ${peak>.002?'detects sound':'is quiet'}. After playback, select Stop & reveal spectrogram.`;
    if(kind==='image'){
      try{for(const normalized of resampler.push(data)){if(mode!=='image')break;const decoded=engine.decode(rxInstance,new Int8Array(normalized.buffer));if(decoded?.length)handleImagePacket(new TextDecoder().decode(decoded),true);}}
      catch(err){finishImageCapture();status('Image decoder stopped: '+err.message,true);}
    }
  };
  input.connect(node);node.connect(ctx.destination);
  $('text-record').disabled=true;$('image-listen').disabled=true;$('text-decode').disabled=kind!=='text';$('image-stop').disabled=kind!=='image';
  $('stego-record').disabled=true;$('stego-stop').disabled=kind!=='stego';
  if(kind==='image')$('image-rx-status').textContent='Listening for image packets\u2026';
  else if(kind==='text')$('text-rx-status').textContent='Recording. Ask the sender to press Send.';
  else $('stego-status').textContent='Recording. Ask the sender to play transmission A or B.';
  status('Microphone is on. Take turns with nearby teams.');
  timeout=setTimeout(()=>{if(mode==='text')finishTextCapture();else if(mode==='stego')finishStegoCapture();else finishImageCapture();},kind==='image'?90000:20000);
}
function showStego(samples,rate,origin){stegoSamples=samples;stegoRate=rate;$('stego-view').hidden=false;drawSpectrogram($('stego-spec'),samples,rate);$('stego-save').disabled=false;$('stego-caption').textContent=`${origin} \u00b7 ${(samples.length/rate).toFixed(1)} seconds. Read the hidden message from these measured frequencies.`;$('stego-status').textContent='Spectrogram ready. Save a screenshot and record the message in your report.';}
function finishStegoCapture(){if(mode!=='stego')return;const a=join(chunks),r=recordingRate;stopCapture();showStego(a,r,'Live microphone recording');status('Microphone stopped. Spectrogram uses your actual recording.');}
function finishTextCapture(){
  if(mode!=='text')return;const a=join(chunks),r=recordingRate;stopCapture();showText(a,r,'Microphone recording');
}
function finishImageCapture(){
  if(mode!=='image')return;const a=join(chunks),r=recordingRate;stopCapture();lastImageSamples=a;lastImageRate=r;
  drawSpectrogram($('image-spec'),a,r,8000);$('image-rx-wav').disabled=false;
  $('image-spec-caption').textContent=`Recorded ${(a.length/r).toFixed(1)} seconds. Brighter areas show stronger received frequencies; they do not form the drawing itself.`;
  status('Microphone stopped. Recording stays on this device.');
}
async function readAudio(file){
  if(!file)throw Error('Choose an audio file first.');if(file.size>30*1024*1024)throw Error('Choose an audio file smaller than 30 MB.');
  const ctx=await audio(),buffer=await ctx.decodeAudioData(await file.arrayBuffer());
  if(buffer.duration>90)throw Error('Use a recording no longer than 90 seconds.');
  const mono=new Float32Array(buffer.length);for(let c=0;c<buffer.numberOfChannels;c++){const a=buffer.getChannelData(c);for(let i=0;i<a.length;i++)mono[i]+=a[i]/buffer.numberOfChannels;}
  return {samples:mono,rate:buffer.sampleRate};
}
function drawSpectrogram(canvas,samples,rate,maxFrequency=4000){
  const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height,left=54,top=10,bottom=30,pw=w-left-10,ph=h-top-bottom;
  ctx.fillStyle='#122238';ctx.fillRect(0,0,w,h);const cols=Math.min(480,pw),rows=128,n=2048;
  for(let x=0;x<cols;x++){
    const start=Math.min(Math.max(0,samples.length-n),Math.round(x/cols*samples.length)),p=spectrum(samples,start,n);
    for(let y=0;y<rows;y++){
      const lo=Math.floor(y*maxFrequency/rows*n/rate),hi=Math.max(lo+1,Math.ceil((y+1)*maxFrequency/rows*n/rate));let energy=0;
      for(let k=lo;k<hi&&k<p.length;k++)energy=Math.max(energy,p[k]);
      const v=Math.max(0,Math.min(1,(10*Math.log10(energy+1e-12)+85)/65));
      ctx.fillStyle=`rgb(${Math.round(18+220*v*v)},${Math.round(34+198*v)},${Math.round(56+110*v)})`;
      ctx.fillRect(left+x*pw/cols,top+ph-(y+1)*ph/rows,pw/cols+1,ph/rows+1);
    }
  }
  ctx.fillStyle='#e7f1ee';ctx.font='12px sans-serif';ctx.textAlign='right';
  for(let f=0;f<=maxFrequency;f+=1000)ctx.fillText(`${f/1000}k`,left-6,Math.max(14,top+ph-f/maxFrequency*ph));
  ctx.textAlign='left';ctx.fillText('Hz',8,16);ctx.fillText('0 s',left,h-8);ctx.textAlign='right';ctx.fillText(`${(samples.length/rate).toFixed(1)} s`,w-10,h-8);ctx.textAlign='left';
}
function showText(samples,rate,origin){
  byteIndex=-1;
  lastTextSamples=samples;lastTextRate=rate;lastText=decodeText(samples,rate);
  $('text-rx-status').textContent=`${origin} \u00b7 ${(samples.length/rate).toFixed(1)} seconds. ${lastText.ok?'Packet decoded.':lastText.error||'Packet found, but its error check failed. Retry the transmission.'}`;
  $('walkthrough').hidden=false;
  $('text-result').textContent=lastText.ok?lastText.text:(lastText.cells.length?'Check failed \u2014 do not accept this message':'No complete packet');
  $('check-result').textContent=lastText.ok?'CRC-8 passed. Inspect the measured decisions below.':'No accepted message. You can still replay or save this recording.';
  drawSpectrogram($('text-spec'),samples,rate);textBackground=$('text-spec').getContext('2d').getImageData(0,0,960,280);
  $('sync-explanation').textContent=lastText.cells.length?`Start marker found at ${lastText.syncTime.toFixed(2)} s. The length byte begins at ${lastText.syncEnd.toFixed(2)} s (packet bit 33); the first character begins at ${(lastText.syncEnd+.64).toFixed(2)} s (packet bit 41). The final byte checks the packet.`:'The receiver could not locate a complete frame. Start recording before the sender begins and stop after all tones finish.';
  $('bit-slider').max=Math.max(0,lastText.cells.length-1);$('bit-slider').value=0;
  for(const id of ['bit-slider','previous-bit','next-bit'])$(id).disabled=!lastText.cells.length;
  updateBit();status('Receiver analysis ready. Measurements come from the selected recording.');
}
function updateBit(){
  const idx=+$('bit-slider').value,c=lastText?.cells[idx];
  for(const [i,id] of ['tone-zero','tone-one'].entries()){$(id).classList.toggle('is-active',!!c&&c.bit===i);$(id).setAttribute('aria-label',`Bit ${i}, ${c&&c.bit===i?'selected':'not selected'}`);}
  if(!c){$('byte-bits').replaceChildren();$('byte-value').textContent='No decoded byte.';$('power-values').textContent='';$('bit-decision').textContent='No bit decision available.';return;}
  const total=c.lo+c.hi+1e-12;
  $('power-values').textContent=`Normalized tone energy: 1200 Hz ${(100*c.lo/total).toFixed(1)}% \u00b7 2200 Hz ${(100*c.hi/total).toFixed(1)}%. These percentages compare the two measured tones, not a probability of correctness.`;
  $('bit-title').textContent=`Packet bit ${idx+33} \u00b7 ${c.time.toFixed(2)}\u2013${(c.time+.08).toFixed(2)} s`;
  $('bit-decision').textContent=`Receiver chose ${c.bit}: the ${c.bit?F1:F0} Hz tone was stronger.${c.confidence<.4?' The tone comparison is weak; this decision is uncertain.':''}`;
  const bi=Math.floor(idx/8),len=lastText.bytes[0],byte=lastText.bytes[bi],isText=bi>0&&bi<=len;
  $('byte-role').textContent=bi===0?'Length byte':isText?`Message character ${bi} of ${len}`:'CRC-8 check byte';
  $('byte-bits').replaceChildren(...Array.from({length:8},(_,j)=>{const el=document.createElement('span');el.textContent=lastText.cells[bi*8+j].bit;el.classList.toggle('selected',j===idx%8);return el;}));
  $('byte-value').textContent=`${byte.toString(2).padStart(8,'0')} \u2192 decimal ${byte}${isText?` \u2192 ${JSON.stringify(String.fromCharCode(byte))}`:bi===0?' characters':' (error check)'}`;
  const canvas=$('text-spec'),ctx=canvas.getContext('2d');ctx.putImageData(textBackground,0,0);
  const x=54+c.time/(lastTextSamples.length/lastTextRate)*896,width=.08/(lastTextSamples.length/lastTextRate)*896;
  ctx.fillStyle='#ffffff35';ctx.fillRect(x,10,width,240);ctx.strokeStyle='#ffb878';ctx.lineWidth=2;ctx.strokeRect(x,10,width,240);
  const zoom=$('byte-spec'),zc=zoom.getContext('2d');
  if(byteIndex!==bi){const start=lastText.cells[bi*8].time;drawSpectrogram(zoom,lastTextSamples.subarray(Math.round(start*lastTextRate),Math.round((start+.64)*lastTextRate)),lastTextRate);byteBackground=zc.getImageData(0,0,960,210);byteIndex=bi;}
  zc.putImageData(byteBackground,0,0);zc.strokeStyle='#d6eceb70';zc.lineWidth=1;
  for(let j=0;j<8;j++)zc.strokeRect(54+j*112,10,112,170);
  zc.fillStyle='#ffffff35';zc.fillRect(54+(idx%8)*112,10,112,170);zc.strokeStyle='#ffb878';zc.lineWidth=2;zc.strokeRect(54+(idx%8)*112,10,112,170);
}
function paint(canvas,data,n,grid=false){const c=canvas.getContext('2d'),w=canvas.width/n;c.clearRect(0,0,canvas.width,canvas.height);data.forEach((v,i)=>{c.fillStyle=PALETTE[v];c.fillRect(i%n*w,Math.floor(i/n)*w,w,w);});if(grid&&n<=24){c.strokeStyle='#667b852b';c.lineWidth=1;for(let k=0;k<=n;k++){c.beginPath();c.moveTo(k*w,0);c.lineTo(k*w,canvas.height);c.moveTo(0,k*w);c.lineTo(canvas.width,k*w);c.stroke();}}}
function draw(){paint($('drawing'),pixels,size,true);}
function changed(){lastTransfer=null;draw();$('image-tx-status').textContent=`${size} \u00d7 ${size} \u00b7 ${pixels.length*2} pixel bits before packet overhead. ${imagePackets(pixels,size,'000000').length} packet(s).`;}
function paintAt(e){const rect=$('drawing').getBoundingClientRect(),x=Math.max(0,Math.min(size-1,Math.floor((e.clientX-rect.left)/rect.width*size))),y=Math.max(0,Math.min(size-1,Math.floor((e.clientY-rect.top)/rect.height*size)));cursor=y*size+x;pixels[cursor]=color;changed();}
function png(canvas,name){canvas.toBlob(b=>{if(b)download(b,name,'image/png');});}
function drawingPng(){const c=document.createElement('canvas');c.width=size*16;c.height=size*16;paint(c,pixels,size);png(c,'my-transmission.png');}
async function prepareImage(){
  await loadEngine();await audio();
  if(lastTransfer)return lastTransfer;
  const packets=imagePackets(pixels,size),inst=modemInstance(),parts=[];
  try{for(const packet of packets){const raw=engine.encode(inst,packet,engine.ProtocolId.GGWAVE_PROTOCOL_AUDIBLE_FAST,35);if(!raw?.length)throw Error('Could not encode this image. Try a smaller size.');parts.push(new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength)),new Float32Array(RATE/2));}}
  finally{engine.free(inst);}
  lastTransfer={samples:join(parts),rate:RATE,packets};
  $('image-tx-status').textContent=`${packets.length} packet(s) \u00b7 ${(lastTransfer.samples.length/lastTransfer.rate).toFixed(1)} seconds. Resend without editing to retry the same transfer.`;return lastTransfer;
}
function handleImagePacket(text,live=false){
  const result=imageRx.accept(text);if(!result)return false;
  $('image-rx-status').textContent=`Transfer ${result.id}: ${result.received}/${result.count} packets received${result.ok===false?' \u00b7 error check failed; retry.':result.ok?' \u00b7 image complete; error check passed.':'. Keep listening.'}`;
  if(result.ok){received=result;paint($('received-image'),result.pixels,result.size);$('received-png').disabled=false;if(live)finishImageCapture();return true;}return false;
}
async function decodeImageFile(file){
  if(processing)throw Error('Wait for the current audio file to finish decoding.');
  stopCapture();stopPlayer();processing=true;
  try{await loadEngine();const {samples,rate}=await readAudio(file);lastImageSamples=samples;lastImageRate=rate;imageRx=new ImageReceiver();received=null;$('received-png').disabled=true;clearReceived();
    $('image-rx-status').textContent='Decoding file\u2026';let completed=false;const inst=modemInstance(),resampler=new ModemInput(rate);
    try{for(let i=0;i<samples.length;i+=1024){const part=new Float32Array(1024);part.set(samples.subarray(i,i+1024));for(const normalized of resampler.push(part)){const res=engine.decode(inst,new Int8Array(normalized.buffer));if(res?.length)completed=handleImagePacket(new TextDecoder().decode(res))||completed;}if(i%(1024*100)===0)await new Promise(r=>setTimeout(r,0));}}
    finally{engine.free(inst);}
    drawSpectrogram($('image-spec'),samples,rate,8000);$('image-rx-wav').disabled=false;$('image-spec-caption').textContent=`File analysis \u00b7 ${(samples.length/rate).toFixed(1)} seconds. No live acoustic link was used for this capture.`;
    if(!completed)$('image-rx-status').textContent+=' No complete checked image recovered. Try a complete practice WAV or a new recording.';status('Image file analysis finished.');
  }finally{processing=false;}
}
function clearReceived(){const c=$('received-image').getContext('2d');c.fillStyle='#122238';c.fillRect(0,0,384,384);}

bind('stop-all',()=>{if(mode==='text')finishTextCapture();else if(mode==='image')finishImageCapture();else if(mode==='stego')finishStegoCapture();else stopCapture();stopPlayer();status('Audio and microphone stopped.');});
bind('clue-play',async()=>{stopCapture();await play(clueWave(),RATE);});
bind('clue-reveal',()=>{$('clue-view').hidden=false;drawSpectrogram($('clue-spec'),clueWave(),RATE);$('clue-caption').textContent='Recovered recording \u00b7 time left to right; frequency bottom to top. What do the bright segments reveal?';});
for(const letter of ['a','b'])bind(`stego-${letter}`,async()=>{stopCapture();const response=await fetch(new URL(`samples/transmission-${letter}.wav`,import.meta.url),{cache:'no-store'});if(!response.ok)throw Error('Transmission audio could not load. Reload the page and retry.');const ctx=await audio(),b=await ctx.decodeAudioData(await response.arrayBuffer());await play(b.getChannelData(0),b.sampleRate);});
bind('stego-record',()=>startCapture('stego'));bind('stego-stop',finishStegoCapture);bind('stego-save',()=>saveWave(stegoSamples,stegoRate,'received-hidden-message.wav'));
$('stego-file').addEventListener('change',guarded(async e=>{if(!e.target.files[0])return;stopCapture();stopPlayer();const {samples,rate}=await readAudio(e.target.files[0]);showStego(samples,rate,'File analysis (supplied audio)');e.target.value='';}));
bind('text-send',async()=>{stopCapture();const a=textWave($('message').value);$('text-tx-status').textContent=`${(a.length/RATE).toFixed(1)} seconds \u00b7 1200/2200 Hz \u00b7 80 ms per bit.`;await play(a,RATE);});
bind('text-save',()=>saveWave(textWave($('message').value),RATE,'text-transmission.wav'));
bind('text-record',()=>startCapture('text'));bind('text-decode',()=>finishTextCapture());
$('text-file').addEventListener('change',guarded(async e=>{if(!e.target.files[0])return;stopCapture();const {samples,rate}=await readAudio(e.target.files[0]);showText(samples,rate,'File analysis');e.target.value='';}));
$('bit-slider').addEventListener('input',updateBit);
bind('next-bit',()=>{$('bit-slider').value=Math.min(+$('bit-slider').max,+$('bit-slider').value+1);updateBit();});
bind('previous-bit',()=>{$('bit-slider').value=Math.max(0,+$('bit-slider').value-1);updateBit();});
bind('replay-capture',()=>play(lastTextSamples,lastTextRate));bind('save-capture',()=>saveWave(lastTextSamples,lastTextRate,'received-text.wav'));
PALETTE.forEach((c,i)=>{const b=document.createElement('button');b.style.background=c;b.title=['Cream','Navy','Teal','Orange'][i];b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(i===color));b.onclick=()=>{color=i;[...$('palette').children].forEach((p,j)=>p.setAttribute('aria-pressed',String(j===i)));};$('palette').append(b);});
$('drawing').addEventListener('pointerdown',e=>{$('drawing').setPointerCapture(e.pointerId);paintAt(e);});
$('drawing').addEventListener('pointermove',e=>{if(e.buttons===1)paintAt(e);});
$('drawing').addEventListener('keydown',e=>{const shifts={ArrowLeft:-1,ArrowRight:1,ArrowUp:-size,ArrowDown:size};if(e.key in shifts){e.preventDefault();cursor=Math.max(0,Math.min(pixels.length-1,cursor+shifts[e.key]));draw();const c=$('drawing').getContext('2d'),w=384/size;c.strokeStyle='#c45f27';c.lineWidth=2;c.strokeRect(cursor%size*w,Math.floor(cursor/size)*w,w,w);}else if(e.key===' '){e.preventDefault();pixels[cursor]=color;changed();}});
$('image-size').addEventListener('change',()=>{const n=+$('image-size').value;pixels=Uint8Array.from({length:n*n},(_,i)=>pixels[Math.floor(Math.floor(i/n)*size/n)*size+Math.floor(i%n*size/n)]);size=n;cursor=0;changed();});
bind('preset',()=>{pixels=preset(size);changed();});bind('clear-image',()=>{pixels.fill(0);changed();});bind('image-png',drawingPng);
$('image-file').addEventListener('change',guarded(async e=>{const file=e.target.files[0];if(!file)return;if(file.size>15*1024*1024)throw Error('Use an image smaller than 15 MB.');const bitmap=await createImageBitmap(file),c=document.createElement('canvas');c.width=size;c.height=size;const ctx=c.getContext('2d');ctx.fillStyle=PALETTE[0];ctx.fillRect(0,0,size,size);const scale=Math.min(size/bitmap.width,size/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(size-w)/2,(size-h)/2,w,h);bitmap.close();const rgb=PALETTE.map(s=>[1,3,5].map(p=>parseInt(s.slice(p,p+2),16))),data=ctx.getImageData(0,0,size,size).data;pixels=Uint8Array.from({length:size*size},(_,i)=>{let best=0,dist=Infinity;rgb.forEach((p,j)=>{const d=p.reduce((s,v,k)=>s+(v-data[i*4+k])**2,0);if(d<dist){dist=d;best=j;}});return best;});changed();e.target.value='';}));
bind('image-send',async()=>{stopCapture();const p=await prepareImage();await play(p.samples,p.rate);});bind('image-wav',async()=>{const p=await prepareImage();saveWave(p.samples,p.rate,'image-transmission.wav');});
bind('image-listen',()=>{received=null;clearReceived();$('received-png').disabled=true;return startCapture('image');});bind('image-stop',finishImageCapture);
$('image-audio-file').addEventListener('change',guarded(async e=>{if(e.target.files[0])await decodeImageFile(e.target.files[0]);e.target.value='';}));
bind('received-png',()=>{if(received)png($('received-image'),'received-image.png');});bind('image-rx-wav',()=>saveWave(lastImageSamples,lastImageRate,'received-image.wav'));
bind('print-report',()=>window.print());
bind('reset-session',()=>{stopCapture();stopPlayer();lastText=null;lastTextSamples=null;lastImageSamples=null;stegoSamples=null;received=null;imageRx=new ImageReceiver();$('walkthrough').hidden=true;$('stego-view').hidden=true;$('stego-save').disabled=true;$('stego-status').textContent='No recording yet.';clearReceived();$('received-png').disabled=true;$('image-rx-wav').disabled=true;$('text-rx-status').textContent='No recording yet.';$('image-rx-status').textContent='No image received yet.';$('image-spec').getContext('2d').clearRect(0,0,640,240);status('Receiver session reset. Your drawing is preserved.');});
window.addEventListener('pagehide',()=>{stopCapture();stopPlayer();});
changed();clearReceived();
loadEngine().then(()=>{for(const id of ['image-send','image-wav','image-listen'])$(id).disabled=false;changed();}).catch(e=>{$('image-tx-status').textContent=e.message;status('Text and clue activities are available; the image modem failed to load.',true);});
