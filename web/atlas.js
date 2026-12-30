import { xbrzScale } from './xbrz.js';

const maps = [
  ['樱花庭院','桜の庭','唤醒春风','春風を呼ぶ','樱吹雪','桜吹雪','#76dbea','#fff2ca','#76c996','#ffacc9'],
  ['海底世界','海の世界','修复珊瑚礁','サンゴを育てる','鱼群回游','魚の回遊','#4aefeb','#16488d','#f9bf90','#83ffef'],
  ['星空森林','星の森','收集星光','星の光を集める','流星雨','流星群','#201651','#9462cd','#347282','#affe83'],
  ['雪山村庄','雪の村','点亮炉火','暖炉を灯す','极光之夜','オーロラ','#203971','#95dcf8','#effaff','#ffffff'],
  ['未来都市','未来都市','接通电网','電源をつなぐ','空轨通车','空中列車','#301657','#ff739d','#4a4788','#5afffa'],
];
const dialog = document.querySelector('#atlas');
const screen = dialog.querySelector('canvas');
const output = screen.getContext('2d');
const layer = document.createElement('canvas');
layer.width = layer.height = 128;
const pen = layer.getContext('2d',{willReadFrequently:true});
const points = [[21,67],[63,41],[106,79]];
const ink = '#302345';
const white = '#fffce6';
const key = 'ggpt-atlas-1';
let area = 0, mask = 0, tick = 0, timer, scale, image, pixels;
let x, y, targetX, targetY;
const ja = () => document.documentElement.lang === 'ja';
const rnd = n => Math.abs(Math.sin(n*31.73)*1933)%1;
function box(a,b,w,h,c) {
  pen.fillStyle=c;
  pen.fillRect(Math.round(a),Math.round(b),Math.round(w),Math.round(h));
}
function oval(a,b,w,h,c) {
  for(let i=-h;i<=h;i++){
    const d=Math.round(w*Math.sqrt(1-i*i/(h*h)));
    box(a-d,b+i,2*d+1,1,c);
  }
}
function peak(a,b,r,c) {
  for(let i=0;i<r;i++) box(a-i,b+i,i*2+1,1,c);
}
function star(a,b,c){
  box(a-2,b,5,1,c);
  box(a,b-2,1,5,c);
}
function scenery(areaIndex=area, progress=mask, time=tick) {
  const area=areaIndex, mask=progress, tick=time;
  const [,,,,,,sky,horizon,ground,light] = maps[area];
  const full=mask===7;
  const g=pen.createLinearGradient(0,0,0,91);
  g.addColorStop(0,sky);
  g.addColorStop(1,horizon);
  box(0,0,128,128,g);
  if(area>=2) {
    for(let i=0;i<55;i++) box(rnd(i)*128,rnd(i+80)*58,1,1,white);
    oval(90,23,13,13,area===4?'#ffbb77':white);
    if(area===2) oval(96,19,12,12,'#44307d');
  }
  if(area===3 && full) for(let i=0;i<128;i++)
    box(i,6+8*Math.sin(i/17+tick/20),1,12+9*Math.sin(i/11),'#67ffd792');
  if(area===0 || area===3) {
    for(const [a,b] of [[15,48],[79,33],[118,52],[42,44]]){
      peak(a,b,57,'#819ccc');
      peak(a,b,15,white);
      for(let j=0;j<40;j++) box(a+j/2,b+j,1+j/2,1,'#6479ac');
    }
    box(0,80,128,18,area===0?'#56c4db':'#b8d5f9');
  }
  box(0,96,128,32,ground);
  for(let i=0;i<58;i++) box(rnd(i)*128,97+rnd(i+23)*30,4,1,'#ffffff59');
  if(area===0) {
    for(const a of [7,113,27]){
      box(a,29,6,68,'#764057');
      for(let i=0;i<20;i++){
        const u=a+rnd(i)*40-20,v=14+rnd(i+1)*39;
        oval(u,v,14,10,'#cd5087');
        oval(u,v-4,14,10,i%2?light:'#ffe1e7');
      }
    }
    for(const a of [48,81]){
      box(a,53,5,34,'#b8343e'); box(a,53,2,34,'#ff6944');
      box(a,81,5,6,ink);
    }
    box(38,48,58,5,ink); box(40,53,54,4,'#f45137'); box(43,61,48,3,'#bd3338');
    for(let i=0;i<70;i++){
      const v=78+Math.pow((i-35)/10,2);
      box(30+i,v,1,6,'#9e3549'); box(30+i,v,1,2,'#ffdb91');
      if(i%7===0) box(30+i,v-7,2,9,ink);
      box(30+i,v-6,1,2,'#ee4338');
    }
  } else if(area===1) {
    for(let i=0;i<120;i++) {
      for(const a of [26,53,110]) box(a-i*.46,i,6+i*.08,1,'#dfffff24');
    }
    for(let i=0;i<10;i++){
      const u=i*14,v=55+rnd(i)*32;
      box(u,v,9,96-v,'#285891'); box(u-2,v,13,4,'#508ac0');
      for(let j=0;j<26;j++) box(u+Math.sin(j/4+tick/9)*2,96-j,3,1,'#38c7ac');
    }
    points.forEach(([a],i)=>{
      const c=mask & (1<<i)?'#ff647f':'#987ab4';
      box(a,75,4,25,c);
      for(const d of [-1,1]){
        box(a+8*d,81+d*4,4,11,c);box(a+Math.min(0,d*8),89+d*4,12,4,c);
      }
    });
    if(full) for(let i=0;i<7;i++){
      const u=(tick*2+i*19)%150-10,v=19+rnd(i)*40;
      oval(u,v,5,3,'#ffba48');box(u-7,v-2,4,5,'#ff7764');box(u+2,v-1,1,1,ink);
    }
  } else if(area===2) {
    for(let i=0;i<13;i++){
      const a=i*11;
      box(a,36+rnd(i)*22,4,60,'#342863');
      peak(a,27+rnd(i)*25,26,'#333361');
    }
    for(const a of [3,119]){
      box(a-6,0,15,107,ink);
      for(let i=0;i<15;i++) oval(a+rnd(i)*40-20,rnd(i+15)*42,14,12,i%2?'#173650':'#185467');
    }
    for(let i=0;i<9;i++){
      const a=i*16,b=79+rnd(i)*28;
      box(a-2,b,5,11,white);oval(a,b,7,5,i%2?'#55ece7':'#ff84cb');box(a-3,b-2,3,2,white);
    }
    if(full) for(let i=0;i<4;i++) for(let j=0;j<14;j++)
      box(111-(tick*3+i*25)%96+j,6+(tick*3+i*25)%56-j,2,1,white);
  } else if(area===3) {
    for(let a=0;a<140;a+=13){
      peak(a,56+rnd(a)*10,32,'#25547a');peak(a,56+rnd(a)*10,12,white);
    }
    points.forEach(([a],i)=>{
      const b=i===1?69:81;
      box(a-14,b,29,22,'#a75550');box(a+6,b-13,5,14,ink);
      peak(a,b-16,20,'#72354c');peak(a,b-19,20,white);
      box(a-4,b+9,8,13,ink);
      for(const d of [-1,1]) box(a+d*9-2,b+7,5,7,mask&(1<<i)?'#ffda59':'#363965');
    });
  } else {
    for(let i=0;i<14;i++){
      const a=i*10,b=25+rnd(i)*43;
      box(a,b,12,96-b,ink);box(a+5,b-8,1,8,ink);
      box(a,b,2,96-b,i%2?'#cf55c4':'#5651b5');
      for(let j=b+4;j<96;j+=6) box(a+4,j,5,2,mask&(1<<(i%3))?light:'#625190');
    }
    for(let i=-8;i<=8;i++) for(let j=0;j<32;j++) box(64+i*(8+j*.6),96+j,1,1,'#be69ff');
    for(const b of [99,105,114,126]) box(0,b,128,1,'#be69ff');
    box(0,73,128,5,ink);box(0,73,128,1,light);
    if(full) for(let i=0;i<3;i++){
      const u=(tick*3)%210-77+i*25;
      box(u,62,24,11,white);box(u,64,24,5,'#3074b0');box(u,70,24,2,'#ff427a');
    }
  }
  for(let i=0;i<(full?45:16);i++){
    const a=rnd(i)*128+Math.sin(tick/7+i)*4,b=(rnd(i+34)*128+(area===1?-tick:tick)+128)%128;
    if(area===2) star(a,b,light);
    else box(a,b,2,area===4?5:2,light);
  }
}

function render() {
  tick++;
  scenery();
  points.forEach(([a,b],i)=>{
    if(mask & (1<<i)) return;
    oval(a,b,8,8,ink);
    oval(a,b,7,7,'#fca933');
    oval(a,b,6,6,'#ffdf48');
    star(a,b,ink);
    if(tick%8<4) star(a+6,b-6,white);
  });
  x+=Math.sign(targetX-x)*Math.min(6,Math.abs(targetX-x));
  y+=Math.sign(targetY-y)*Math.min(6,Math.abs(targetY-y));
  const v=y+Math.round(Math.sin(tick/2));
  oval(x,y+9,9,2,'#21123152');
  for(const d of [-1,1]){
    oval(x+5*d,v-6,3,4,ink);
    oval(x+5*d,v-6,2,3,white);
  }
  oval(x,v,9,8,ink);oval(x,v,8,7,white);
  for(const d of [-1,1]){
    box(x+3*d-1,v-2,2,3,ink);
    box(x+5*d-1,v+2,3,2,'#ff9394');
  }
  box(x-1,v+2,2,1,ink);
  box(x-5,v+6,11,2,'#ef445a');
  if(scale===1) output.drawImage(layer,0,0);
  else {
    const raw=pen.getImageData(0,0,128,128);
    xbrzScale(scale,new Uint32Array(raw.data.buffer),pixels,128,128,'argbUnbuffered');
    output.putImageData(image,0,0);
  }
}
const progressKey=()=>key+'-'+area;
function update() {
  const count=mask.toString(2).split('1').length-1;
  const offset=ja()?1:0;
  dialog.querySelector('h2').textContent=maps[area][offset];
  dialog.querySelector('#quest').textContent=maps[area][(mask===7?4:2)+offset]+'  ·  '+count+'/3';
  buttons.forEach((button,i)=>{
    button.textContent=maps[i][offset];
    button.setAttribute('aria-pressed',String(i===area));
  });
}
function travel(i){
  area=i;
  mask=0;
  try { mask=Number(localStorage.getItem(progressKey()))&7; } catch {}
  x=targetX=64;
  y=targetY=109;
  tick=0;
  update();
  render();
}
const places=dialog.querySelector('#places');
const buttons=maps.map((_,i)=>{
  const button=document.createElement('button');
  button.className='secondary';
  button.onclick=()=>travel(i);
  places.append(button);
  return button;
});
const replay=document.createElement('button');
replay.className='secondary';
places.append(replay);
replay.onclick=()=>{
  try { localStorage.removeItem(progressKey()); } catch {}
  travel(area);
};
function visit(a,b){
  targetX=Math.max(10,Math.min(117,Math.round(a)));
  targetY=Math.max(12,Math.min(116,Math.round(b)));
  const i=points.findIndex(([u,v])=>Math.hypot(u-a,v-b)<14);
  if(i<0 || mask&(1<<i)) return;
  mask|=1<<i;
  try { localStorage.setItem(progressKey(),String(mask)); } catch {}
  update();
}
screen.onclick=e=>{
  const r=screen.getBoundingClientRect();
  visit((e.clientX-r.left)*128/r.width,(e.clientY-r.top)*128/r.height);
};
screen.tabIndex=0;
screen.onkeydown=e=>{
  if(e.key!=='Enter' && e.key!==' ') return;
  e.preventDefault();
  const next=points.find((_,i)=>!(mask&(1<<i)));
  if(next) visit(...next);
};
for(const button of document.querySelectorAll('[data-atlas]')) button.onclick=()=>{
  scale=Number(document.querySelector('[data-quality].selected')?.dataset.quality)||1;
  screen.width=screen.height=128*scale;
  screen.style.imageRendering=scale===1?'pixelated':'auto';
  image=new ImageData(screen.width,screen.height);
  pixels=new Uint32Array(image.data.buffer);
  replay.textContent=ja()?'やり直す':'本图重玩';
  screen.setAttribute('aria-label',ja()?'星をタップ、または Enter':'点击星星或按回车探索');
  travel(area);
  dialog.showModal();
  timer=setInterval(()=>{ if(!document.hidden) render(); },100);
};
dialog.querySelector('.modal-close').onclick=()=>dialog.close();
dialog.onclose=()=>{ clearInterval(timer); image=pixels=null; };

// The ROM draws pets, objects and controls. Only replace marked terrain pixels.
// Keep preview controls, its guide and the live firmware layer independent.
export const mapNames = () => maps.map(row=>row[ja()?1:0]);
const merged = new Uint32Array(128*128);
let cachedScene, cachedArea, cachedTick;
// Cosmetic reactions only. Never feed these thresholds back into firmware.
export function blendTerrain(native, terrain, index, pet) {
  const time = Math.floor(performance.now()/125);
  if (cachedArea!==index || cachedTick!==time) {
    const awake = pet && !pet.sick;
    const flourish = awake && [pet.happiness>=10, pet.hunger>=3, pet.happiness>=10,
      pet.cleanliness>=2, pet.hunger>=3][index];
    scenery(index,flourish?7:0,time%100000);
    cachedScene = new Uint32Array(pen.getImageData(0,0,128,128).data.buffer);
    cachedArea=index;
    cachedTick=time;
  }
  merged.set(new Uint32Array(native.buffer));
  for (let i=0;i<merged.length;i++) if(terrain[i]) merged[i]=cachedScene[i];
  return new Uint8ClampedArray(merged.buffer);
}
