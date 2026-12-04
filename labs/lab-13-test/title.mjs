import {glyphRows} from './codec.mjs?v=1a14525487d5';
const card=document.querySelector('.sound-hero'),canvas=document.getElementById('title-spectrum'),button=document.getElementById('title-pause'),ctx=canvas.getContext('2d');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');let phase=0,paused=reduced.matches;
function plot(){
  ctx.clearRect(0,0,1100,150);ctx.fillStyle='#8cddc2';ctx.shadowColor='#8cddc2';ctx.shadowBlur=5;
  if(phase===1){for(let band=0;band<6;band++)for(let x=0;x<100;x++){const y=18+band*20+Math.round(Math.sin(x*.31+band*1.7)*2)*4;ctx.globalAlpha=.35+((x*17+band*11)%10)/16;ctx.fillRect(x*11,y,12,3);}}
  if(phase===2){const letters=glyphRows('TRANSMISSION'),unit=1100/(letters.length*6);letters.forEach((rows,l)=>{for(let y=0;y<7;y++)for(let x=0;x<5;x++)if(rows[y][x]==='1'){ctx.globalAlpha=.8;ctx.fillRect((l*6+x)*unit,y*19+8,unit*.95,9);}});}
  ctx.globalAlpha=1;card.dataset.phase=String(phase);
}
function setButton(){button.setAttribute('aria-pressed',String(paused));button.textContent=paused?'Play title animation':'Pause title animation';}
button.addEventListener('click',()=>{paused=!paused;if(paused){phase=0;plot();}setButton();});
reduced.addEventListener('change',e=>{paused=e.matches;if(paused){phase=0;plot();}setButton();});
setInterval(()=>{if(paused||document.hidden)return;phase=(phase+1)%3;plot();},5500);
plot();setButton();
