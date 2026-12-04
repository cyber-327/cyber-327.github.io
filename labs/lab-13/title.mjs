import {glyphRows} from './codec.mjs?v=1a14525487d5';
const card=document.querySelector('.sound-hero'),canvas=document.getElementById('title-spectrum'),button=document.getElementById('title-pause'),word=document.getElementById('title-word'),ctx=canvas.getContext('2d');
const words=[['en','Transmission.'],['ja','伝送。'],['ko','전송.'],['es','Transmisión.'],['ru','Передача.'],['zh','传输。']];
const frames=words.flatMap(([lang,text],index)=>[{view:'text',lang,text},{view:'abstract',pattern:index}]);
frames.push({view:'spectrogram'},{view:'abstract',pattern:6});
const reduced=matchMedia('(prefers-reduced-motion: reduce)');let phase=0,paused=reduced.matches;
function abstract(pattern){
  for(let band=0;band<6;band++)for(let x=0;x<100;x++){
    const t=x/100;let offset;
    switch(pattern){
      case 0:offset=Math.sin(x*.31+band*1.7)*8;break;
      case 1:offset=((Math.floor(x/5)+band)%4-1.5)*5;break;
      case 2:offset=Math.sin(t*Math.PI*2)*12;break;
      case 3:offset=((x+band*4)%18-9)*1.3;break;
      case 4:offset=Math.sin(x*.11+band)*6+Math.cos(x*.49)*4;break;
      case 5:offset=(Math.floor(x/7)%2?1:-1)*(band+2)*1.8;break;
      default:offset=Math.cos(t*Math.PI*4+band)*9;
    }
    const y=17+band*21+offset;
    ctx.globalAlpha=.35+((x*17+band*11+pattern*3)%10)/16;
    ctx.fillRect(x*11,y,pattern===4?7:12,pattern===2?4:3);
  }
}
function plot(){
  const frame=frames[phase];ctx.clearRect(0,0,1100,150);ctx.fillStyle='#8cddc2';ctx.shadowColor='#8cddc2';ctx.shadowBlur=5;
  if(frame.view==='text'){word.textContent=frame.text;word.lang=frame.lang;}
  if(frame.view==='abstract')abstract(frame.pattern);
  if(frame.view==='spectrogram'){const letters=glyphRows('TRANSMISSION'),unit=1100/(letters.length*6);letters.forEach((rows,l)=>{for(let y=0;y<7;y++)for(let x=0;x<5;x++)if(rows[y][x]==='1'){ctx.globalAlpha=.8;ctx.fillRect((l*6+x)*unit,y*19+8,unit*.95,9);}});}
  ctx.globalAlpha=1;card.dataset.phase=String(phase);card.dataset.view=frame.view;
}
function setButton(){button.setAttribute('aria-pressed',String(paused));button.textContent=paused?'Play title animation':'Pause title animation';}
button.addEventListener('click',()=>{paused=!paused;if(paused){phase=0;plot();}setButton();});
reduced.addEventListener('change',e=>{paused=e.matches;if(paused){phase=0;plot();}setButton();});
setInterval(()=>{if(paused||document.hidden)return;phase=(phase+1)%frames.length;plot();},1500);
plot();setButton();
