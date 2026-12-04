// The teaching modem is deliberately small: 1200/2200 Hz BFSK, 80 ms/bit.
// Every displayed decision comes from received samples, never the sender's text.
export const RATE = 48000, BIT_SECONDS = 0.08, F0 = 1200, F1 = 2200;
export const PALETTE = ['#f7f3ea', '#182b42', '#168a89', '#e77c3b'];
export const SYNC = '1101110110101010';
// Keep the advanced modem at its native 48 kHz, including on 44.1 kHz devices.
export class Resampler {
  constructor(from,to=RATE){this.step=from/to;this.position=0;this.tail=new Float32Array(0);}
  push(input){
    if(this.step===1)return input;
    const a=new Float32Array(this.tail.length+input.length);a.set(this.tail);a.set(input,this.tail.length);
    const out=[];let p=this.position;
    while(Math.floor(p)+1<a.length){const i=Math.floor(p),t=p-i;out.push(a[i]*(1-t)+a[i+1]*t);p+=this.step;}
    const used=Math.floor(p);this.tail=a.slice(used);this.position=p-used;
    return Float32Array.from(out);
  }
}
export class ModemInput {
  constructor(rate){this.resampler=new Resampler(rate);this.pending=new Float32Array(0);}
  push(input){
    const next=this.resampler.push(input),a=new Float32Array(this.pending.length+next.length);a.set(this.pending);a.set(next,this.pending.length);
    const blocks=[];let pos=0;for(;pos+1024<=a.length;pos+=1024)blocks.push(a.slice(pos,pos+1024));this.pending=a.slice(pos);return blocks;
  }
}
export function crc8(bytes) {
  let crc=0; for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc&128)?((crc<<1)^7)&255:(crc<<1)&255;} return crc;
}
export const bitsOf = bytes => [...bytes].map(b=>b.toString(2).padStart(8,'0')).join('');
export function textPacket(text) {
  if(!/^[\x20-\x7e]{1,8}$/.test(text))throw Error('Use 1–8 characters: letters, numbers, spaces or punctuation.');
  const bytes=Uint8Array.from([text.length,...new TextEncoder().encode(text)]);
  return '10'.repeat(8)+SYNC+bitsOf([...bytes,crc8(bytes)]);
}
export function textWave(text,rate=RATE) {
  const bits=textPacket(text),n=Math.round(rate*BIT_SECONDS),lead=Math.round(rate*0.25);
  const out=new Float32Array(lead*2+bits.length*n);
  for(let b=0;b<bits.length;b++)for(let j=0;j<n;j++){
    const ramp=Math.min(1,j/(rate*.003),(n-1-j)/(rate*.003));
    out[lead+b*n+j]=.45*ramp*Math.sin(2*Math.PI*(bits[b]==='1'?F1:F0)*j/rate);
  } return out;
}
export function tonePower(samples,start,n,freq,rate) {
  const c=2*Math.cos(2*Math.PI*freq/rate);let a=0,b=0;
  for(let i=0;i<n;i++){const v=(samples[start+i]||0)+c*a-b;b=a;a=v;}
  return Math.max(0,(a*a+b*b-c*a*b)/(n*n));
}
export function decodeText(samples,rate) {
  const hop=Math.round(rate*.01),energies=[];
  for(let s=0;s+hop<=samples.length;s+=hop)energies.push([tonePower(samples,s,hop,F0,rate),tonePower(samples,s,hop,F1,rate)]);
  let failed=null;
  for(let phase=0;phase<8;phase++){
    const cells=[];
    for(let s=phase;s+7<energies.length;s+=8){
      let lo=0,hi=0;for(let k=2;k<6;k++){lo+=energies[s+k][0];hi+=energies[s+k][1];}
      cells.push({bit:hi>lo?1:0,lo:lo/4,hi:hi/4,time:s*hop/rate,confidence:Math.abs(hi-lo)/(hi+lo+1e-12)});
    }
    const bits=cells.map(c=>c.bit).join('');let pos=-1;
    while((pos=bits.indexOf(SYNC,pos+1))>=0){
      const from=pos+16;
      if(from+8>cells.length)continue;
      const len=parseInt(bits.slice(from,from+8),2);
      if(len<1||len>8||from+(len+2)*8>cells.length)continue;
      const data=Uint8Array.from({length:len+2},(_,i)=>parseInt(bits.slice(from+i*8,from+(i+1)*8),2));
      const frame=cells.slice(from,from+(len+2)*8);
      if(frame.reduce((s,c)=>s+c.lo+c.hi,0)/frame.length<1e-8)continue;
      const result={ok:crc8(data.slice(0,-1))===data.at(-1),text:new TextDecoder().decode(data.slice(1,-1)),bytes:[...data],cells:frame,syncTime:cells[pos].time,syncEnd:cells[from].time,rate};
      if(result.ok)return result;failed??=result;
    }
  }
  return failed||{ok:false,cells:[],text:'',error:'No complete packet found. Start recording before Send, move closer, then retry in a quiet moment.'};
}
export function wavBytes(samples,rate=RATE) {
  const a=new ArrayBuffer(44+samples.length*2),v=new DataView(a),str=(p,s)=>[...s].forEach((c,i)=>v.setUint8(p+i,c.charCodeAt(0)));
  str(0,'RIFF');v.setUint32(4,a.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,samples.length*2,true);
  samples.forEach((s,i)=>v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,s))*32767),true));return new Uint8Array(a);
}
export function packPixels(pixels) {const a=new Uint8Array(Math.ceil(pixels.length/4));pixels.forEach((p,i)=>a[i>>2]|=(p&3)<<(6-2*(i%4)));return a;}
export function unpackPixels(bytes,size) {return Uint8Array.from({length:size*size},(_,i)=>(bytes[i>>2]>>(6-2*(i%4)))&3);}
const to64 = a => btoa(String.fromCharCode(...a));
export function imagePackets(pixels,size,id=Math.random().toString(16).slice(2,8).padEnd(6,'0')) {
  if(![8,16,24,32].includes(size)||pixels.length!==size*size)throw Error('Unsupported image size.');
  const a=packPixels(pixels),crc=crc8([size,...a]).toString(16).padStart(2,'0'),count=Math.ceil(a.length/66);
  return Array.from({length:count},(_,i)=>`I13:${id}:${i}:${count}:${size}:${crc}:${to64(a.slice(i*66,(i+1)*66))}`);
}
export class ImageReceiver {
  constructor(){this.frames=new Map();}
  accept(text){
    const m=/^I13:([0-9a-f]{6}):(\d+):(\d+):(8|16|24|32):([0-9a-f]{2}):([A-Za-z0-9+/]+={0,2})$/.exec(text);
    if(!m)return null;
    const [,id,ix,n,sz,crc,b64]=m,i=+ix,count=+n,size=+sz;
    if(count!==Math.ceil(size*size/4/66)||i>=count||b64.length>88)return null;
    let part;try{part=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}catch{return null;}
    const expected=Math.min(66,size*size/4-i*66);if(part.length!==expected)return null;
    let f=this.frames.get(id);
    if(!f){if(this.frames.size>=12)this.frames.delete(this.frames.keys().next().value);f={parts:new Map(),count,size,crc};this.frames.set(id,f);}
    if(f.count!==count||f.size!==size||f.crc!==crc)return null;
    f.parts.set(i,part);
    if(f.parts.size!==count)return {id,received:f.parts.size,count};
    const data=Uint8Array.from(Array.from({length:count},(_,j)=>[...f.parts.get(j)]).flat());
    const ok=crc8([size,...data])===parseInt(crc,16);
    return {id,received:count,count,ok,size,pixels:ok?unpackPixels(data,size):null};
  }
}
export function preset(size=16) {return Uint8Array.from({length:size*size},(_,i)=>{const x=i%size,y=Math.floor(i/size),dx=x-size/2+.5,dy=y-size/2+.5;return dx*dx+dy*dy<(size*.43)**2?((y>size*.56&&Math.abs(dx)<size*.22)?3:((Math.abs(dx)>size*.14&&Math.abs(dx)<size*.27&&y>size*.27&&y<size*.46)?1:2)):0;});}
const GLYPHS={A:'01110/10001/10001/11111/10001/10001/10001',E:'11111/10000/10000/11110/10000/10000/11111',I:'11111/00100/00100/00100/00100/00100/11111',K:'10001/10010/10100/11000/10100/10010/10001',L:'10000/10000/10000/10000/10000/10000/11111',M:'10001/11011/10101/10101/10001/10001/10001',N:'10001/11001/11001/10101/10011/10011/10001',O:'01110/10001/10001/10001/10001/10001/01110',R:'11110/10001/10001/11110/10100/10010/10001',S:'01111/10000/10000/01110/00001/00001/11110',T:'11111/00100/00100/00100/00100/00100/00100',V:'10001/10001/10001/10001/10001/01010/00100',W:'10001/10001/10001/10101/10101/11011/10001',Y:'10001/10001/01010/00100/00100/00100/00100'};
export const glyphRows = word => [...word].map(c=>{if(!GLYPHS[c])throw Error('Unsupported sound-art letter.');return GLYPHS[c].split('/');});
export function stegoWave(word,rate=RATE) {
  const letters=glyphRows(word),cols=word.length*6+1,slot=Math.round(rate*.16),out=new Float32Array(cols*slot);
  letters.forEach((rows,l)=>{for(let x=0;x<5;x++)for(let y=0;y<7;y++)if(rows[y][x]==='1')for(let j=0;j<slot;j++){const ramp=Math.min(1,j/(rate*.004),(slot-j-1)/(rate*.004));out[((l*6)+x+1)*slot+j]+=.09*ramp*Math.sin(2*Math.PI*(1100+(6-y)*350)*j/rate);}});return out;
}
export const clueWave = (rate=RATE) => stegoWave('KEY',rate);
// FFT powers for the recorded spectrogram (also used for supplied WAV files).
export function spectrum(samples,start,n=2048) {
  const re=new Float64Array(n),im=new Float64Array(n);
  for(let i=0;i<n;i++)re[i]=(samples[start+i]||0)*(.5-.5*Math.cos(2*Math.PI*i/(n-1)));
  for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j)[re[i],re[j]]=[re[j],re[i]];}
  for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len;for(let i=0;i<n;i+=len){let wr=1,wi=0;const cr=Math.cos(ang),ci=Math.sin(ang);for(let j=0;j<len/2;j++){const a=i+j,b=a+len/2,tr=wr*re[b]-wi*im[b],ti=wr*im[b]+wi*re[b];re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;[wr,wi]=[wr*cr-wi*ci,wr*ci+wi*cr];}}}
  return Float64Array.from({length:n/2},(_,i)=>(re[i]*re[i]+im[i]*im[i])/(n*n));
}
