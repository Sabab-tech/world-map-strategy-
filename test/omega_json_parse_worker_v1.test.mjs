import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source=fs.readFileSync(new URL('../omega_json_parse_worker_v1.js',import.meta.url),'utf8');

test('JSON parse worker decodes transferred buffers and parses text payloads',()=>{
  const posted=[];
  const self={postMessage:value=>posted.push(value)};
  vm.runInNewContext(source,{self,TextDecoder,ArrayBuffer,JSON,Error,String});
  self.onmessage({data:{id:1,text:JSON.stringify({name:'OMEGA',countries:197})}});
  assert.equal(posted[0].id,1);
  assert.equal(JSON.stringify(posted[0].value),JSON.stringify({name:'OMEGA',countries:197}));
  const bytes=new TextEncoder().encode(JSON.stringify({features:197})).buffer;
  self.onmessage({data:{id:2,bytes}});
  assert.equal(posted[1].id,2);
  assert.equal(JSON.stringify(posted[1].value),JSON.stringify({features:197}));
});

test('JSON parse worker reports malformed payloads without crashing its message loop',()=>{
  const posted=[];
  const self={postMessage:value=>posted.push(value)};
  vm.runInNewContext(source,{self,TextDecoder,ArrayBuffer,JSON,Error,String});
  self.onmessage({data:{id:9,text:'{broken json'}});
  assert.equal(posted[0].id,9);
  assert.match(posted[0].error,/JSON|Unexpected|property/i);
});
