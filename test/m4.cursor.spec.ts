import {encodeDiscoveryCursor,decodeDiscoveryCursor,pageLimit,DISCOVERY_CURSOR_TTL} from '../src/matching/matching-cursor';
const secret='synthetic-only-cursor-key-32-bytes-long';
const now=1200000,viewer='account',duo='duo',pos={score:80,id:'11111111-1111-4111-8111-111111111111'};
describe('M4 cursor safety',()=>{
 it('round-trips ranked position, bounded to the viewer and duo',()=>{
  const raw=encodeDiscoveryCursor(viewer,duo,pos,now,secret);
  expect(decodeDiscoveryCursor(raw,viewer,duo,now,secret)).toEqual(pos);
  expect(()=>decodeDiscoveryCursor(raw,'other',duo,now,secret)).toThrow();
  expect(()=>decodeDiscoveryCursor(raw,viewer,'other',now,secret)).toThrow();
 });
 it('rejects tampering, malformed tokens, rotation and expiry',()=>{
  const raw=encodeDiscoveryCursor(viewer,duo,pos,now,secret);
  expect(()=>decodeDiscoveryCursor(raw+'A',viewer,duo,now,secret)).toThrow();
  expect(()=>decodeDiscoveryCursor(raw,viewer,duo,now,secret+'x')).toThrow();
  expect(()=>decodeDiscoveryCursor(raw,viewer,duo,now+DISCOVERY_CURSOR_TTL,secret)).toThrow();
  for(const input of ['','bad','a.b','x'.repeat(1025)])expect(()=>decodeDiscoveryCursor(input,viewer,duo,now,secret)).toThrow();
 });
 it('rejects signed but invalid rank/id and time boundary',()=>{
  for(const value of [{score:-1,id:pos.id},{score:101,id:pos.id},{score:1.2,id:pos.id},{score:20,id:'bad'}]){
   expect(()=>decodeDiscoveryCursor(encodeDiscoveryCursor(viewer,duo,value,now,secret),viewer,duo,now,secret)).toThrow();
  }
  expect(()=>decodeDiscoveryCursor(encodeDiscoveryCursor(viewer,duo,pos,now+100,secret),viewer,duo,now,secret)).toThrow();
 });
 it('bounds page sizes without coercion',()=>{
  expect(pageLimit(50,50)).toBe(50);for(const x of [0,-1,51,1.1,NaN,Infinity])expect(()=>pageLimit(x,50)).toThrow();
 });
});
