import {availabilityInput,compatibleLocations,distanceKm,CLEAR_AVAILABILITY} from '../src/social/duo-location';
const now=new Date('2026-12-25T12:00:00Z'),from=new Date(+now-1000),until=new Date(+now+3600000);
const member=(cellLat:number|null,cellLng:number|null,radiusKm=25,regionCode='ATL')=>({cellLat,cellLng,radiusKm,regionCode});
describe('M3 approximate location and availability',()=>{
 it('normalizes a region and accepts only integer approximate cells',()=>{
  expect(availabilityInput(from,until,' atl ',338,-844,now)).toEqual({availableFrom:from,availableUntil:until,regionCode:'ATL',cellLat:338,cellLng:-844});
  for(const cell of [[33.8,-844],[901,-844],[338,1800],[338,undefined],[NaN,0],[null,0]])expect(()=>availabilityInput(from,until,'ATL',cell[0] as number,cell[1] as number,now)).toThrow();
 });
 it('rejects invalid, missing, distant and unbounded windows, and clears without retaining a region',()=>{
  for(const [a,b,r] of [[null,until,'ATL'],[from,null,'ATL'],[new Date(NaN),until,'ATL'],[from,new Date(+now-1),'ATL'],[from,until,''],[from,until,'x y'],[from,new Date(+now+8*86400000),'ATL'],[new Date(+now+8*86400000),new Date(+now+9*86400000),'ATL']] as const)expect(()=>availabilityInput(a,b,r,undefined,undefined,now)).toThrow();
  expect(availabilityInput(null,null,undefined,undefined,undefined,now)).toEqual(CLEAR_AVAILABILITY);
  expect(()=>availabilityInput(null,null,'ATL',undefined,undefined,now)).toThrow();
 });
 it('uses great-circle distance, including crossing the antimeridian',()=>{
  expect(distanceKm(member(0,0),member(0,1))).toBeCloseTo(11.12,1);
  expect(distanceKm(member(0,1799),member(0,-1800))).toBeCloseTo(11.12,1);
  expect(distanceKm(member(900,0),member(900,1234))).toBeCloseTo(0,5);
  expect(distanceKm(member(null,null),member(0,0))).toBe(Infinity);
 });
 it('requires mutual radius bounds for every pair and rejects mixed or malformed modes',()=>{
  expect(compatibleLocations([member(0,0),member(0,1,12,'OTHER'),member(0,2,25),member(0,0)])).toBe(true);
  expect(compatibleLocations([member(0,0),member(0,1,10)])).toBe(false);
  expect(compatibleLocations([member(0,0),member(0,2,12),member(0,1)])).toBe(false);
  expect(compatibleLocations([member(null,null),member(0,0)])).toBe(false);
  expect(compatibleLocations([member(null,null),member(null,null,25,'OTHER')])).toBe(false);
  expect(compatibleLocations([member(null,null),member(null,null,1)])).toBe(true);
  expect(compatibleLocations([member(null,null),member(null,null,0)])).toBe(false);
 });
});
