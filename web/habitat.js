// H717ROM1 local runtime adapter. Only the verified Tropical ARC2 landscape
// resource is marked. No assets or package data are embedded here.
const RESOURCE = 0x8adf80;
const SIZE = 120700;
const PAGE = 4096;
function crc(bytes) {
  let v = -1;
  for (const byte of bytes) {
    v ^= byte;
    for (let bit=0; bit<8; bit++) v = (v>>>1) ^ ((v&1) ? 0xedb88320 : 0);
  }
  return ~v >>> 0;
}

export function supportsLandscape(bytes) {
  if (bytes.length !== 0x101d040) return false;
  const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.length);
  const word = i=>v.getUint32(i,true);
  if (word(44)!==0x11040 || word(48)!==0x1d040 || word(28)!==PAGE ||
      word(32)!==4096 || word(48)+0x1000000!==bytes.length) return false;
  for (let page=0; page<4096; page++) {
    const i=word(44)+page*12;
    if (word(i)!==word(48)+page*PAGE || word(i+4)!==PAGE) return false;
  }
  const start=word(48)+RESOURCE;
  if (crc(bytes.subarray(start,start+SIZE))!==0x1798e652) return false;
  for (const n of [0x8ad,0x8ae]) {
    const a=word(48)+n*PAGE;
    if (crc(bytes.subarray(a,a+PAGE))!==word(word(44)+12*n+8)) return false;
  }
  return true;
}

// Reserve unused RGB565 values in this specific build. The firmware composites
// its own sprites over the marked tiles, so even identical pet/terrain colors
// remain separate. The worker restores the native LCD before menu recognition.
export function markLandscape(bytes) {
  if (!supportsLandscape(bytes)) return null;
  const copy=new Uint8Array(bytes);
  const v=new DataView(copy.buffer);
  const base=0x1d040+RESOURCE+24;
  const palette=new Uint32Array(258);
  for (let i=0;i<256;i++) {
    const index=i===20 ? 256 : i===153 ? 257 : i;
    const color=v.getUint16(base+i*2,true);
    const r=color>>11, g=color>>5&63, b=color&31;
    palette[index]=(0xff000000 | ((b<<3|b>>2)<<16) | ((g<<2|g>>4)<<8) | (r<<3|r>>2))>>>0;
    v.setUint16(base+i*2,0x3800+index,true);
  }
  for (const n of [0x8ad,0x8ae]) {
    const a=0x1d040+n*PAGE;
    v.setUint32(0x11040+12*n+8,crc(copy.subarray(a,a+PAGE)),true);
  }
  return {copy,palette};
}

export function separateLayer(rgba,palette) {
  const pixels=new Uint32Array(rgba.buffer,rgba.byteOffset,rgba.length/4);
  let layer=null;
  for(let i=0;i<pixels.length;i++){
    const p=pixels[i];
    if((p&255)!==57) continue;
    const index=((p>>10&63)<<5)+(p>>19&31);
    if (!palette[index]) continue;
    pixels[i]=palette[index];
    if(!layer) layer=new Uint8Array(pixels.length);
    layer[i]=1;
  }
  return layer;
}
