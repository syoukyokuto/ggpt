// node tests/habitat.mjs [path-to-local-H717ROM1]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { landscapeLayout, markLandscape, separateLayer, supportsLandscape } from '../web/habitat.js';

assert.equal(markLandscape(new Uint8Array(64)),null);
assert.equal(supportsLandscape(new Uint8Array(0x101d040)),false);
const sample=new Uint8Array([57,0,0,255, 255,255,255,255, 57,0,165,255]);
const lut=new Uint32Array(259);
lut[0]=0xff302010;
assert.deepEqual([...separateLayer(sample,lut)],[1,0,0]);
assert.deepEqual([...sample],[16,32,48,255,255,255,255,255,57,0,165,255]);
assert.equal(separateLayer(sample,lut),null);
if (process.argv[2]) {
  const bytes=new Uint8Array(readFileSync(process.argv[2]));
  const saved=bytes.slice();
  const layout=landscapeLayout(bytes);
  assert.ok(layout, 'landscape package not recognized');
  const {copy,palette}=markLandscape(bytes);
  assert.deepEqual(bytes,saved);
  assert.notEqual(copy.buffer,bytes.buffer);
  assert.equal(supportsLandscape(copy),false);
  const data=new DataView(copy.buffer);
  const original=new DataView(bytes.buffer);
  const rgba=n=>[(n>>11)<<3|n>>13,(n>>5&63)<<2|n>>9&3,(n&31)<<3|n>>2&7,255];
  for(let i=0;i<256;i++){
    const a=0x1d040+layout.resource+24+2*i;
    const pixel=Uint8Array.from(rgba(data.getUint16(a,true)));
    assert.equal(separateLayer(pixel,palette)[0],1);
    const expected=rgba(original.getUint16(a,true));
    assert.ok(pixel.every((v,j)=>v===expected[j]));
  }
  for(let i=0;i<copy.length;i++) if(copy[i]!==bytes[i]){
    const page=layout.pages.find((n)=>i>=0x11040+n*12&&i<0x11040+n*12+12);
    assert.ok((page!==undefined&&((i-0x11040-page*12)>=8&&(i-0x11040-page*12)<12)) ||
      (i>=0x1d040+layout.resource+24&&i<0x1d040+layout.resource+24+512));
  }
  bytes[0x1d040+layout.resource+24]^=1;
  assert.equal(markLandscape(bytes),null);
}
