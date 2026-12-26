import { BadRequestException } from '@nestjs/common';

export type LocationCell = {cellLat:number|null;cellLng:number|null;regionCode:string|null};
export const CLEAR_AVAILABILITY = {availableFrom:null,availableUntil:null,regionCode:null,cellLat:null,cellLng:null} as const;
export const MAX_WINDOW_MS = 7*86400000;

/** Integer tenths of a degree: a user-chosen approximate cell, never raw GPS. */
export function availabilityInput(from:Date|null,until:Date|null,regionCode?:string,cellLat?:number,cellLng?:number,now=new Date()){
  if(from===null&&until===null){
    if(regionCode!==undefined||cellLat!==undefined||cellLng!==undefined)throw new BadRequestException('Clearing availability cannot include location');
    return CLEAR_AVAILABILITY;
  }
  const region=typeof regionCode==='string'?regionCode.trim().toUpperCase():'';
  if(!from||!until||!Number.isFinite(+from)||!Number.isFinite(+until)||from>=until||until<=now||
     +until-+from>MAX_WINDOW_MS||+until-+now>MAX_WINDOW_MS||! /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(region))
    throw new BadRequestException('Invalid availability window or region');
  if((cellLat===undefined)!==(cellLng===undefined)||
     (cellLat!==undefined&&(!Number.isInteger(cellLat)||cellLat< -900||cellLat>900||!Number.isInteger(cellLng)||cellLng!< -1800||cellLng!>1799)))
    throw new BadRequestException('Use both approximate integer cell coordinates or neither');
  return {availableFrom:from,availableUntil:until,regionCode:region,cellLat:cellLat??null,cellLng:cellLng??null};
}
export function distanceKm(a:LocationCell,b:LocationCell):number {
  if(a.cellLat===null||a.cellLng===null||b.cellLat===null||b.cellLng===null)return Infinity;
  const radians=Math.PI/1800;
  const latA=a.cellLat*radians,latB=b.cellLat*radians;
  const v=Math.sin((latB-latA)/2)**2+Math.cos(latA)*Math.cos(latB)*Math.sin((b.cellLng-a.cellLng)*radians/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,v))));
}
type RadiusMember=LocationCell & {radiusKm:number};
/** A radius constraint applies to every pair, using each person's own preference. No mixed mode. */
export function compatibleLocations(members:RadiusMember[]):boolean {
  if(members.length<2||members.some(m=>!m.regionCode||!Number.isFinite(m.radiusKm)||m.radiusKm<1||m.radiusKm>250))return false;
  const coarse=members.every(m=>m.cellLat!==null&&m.cellLng!==null);
  if(!coarse)return members.every(m=>m.cellLat===null&&m.cellLng===null&&m.regionCode===members[0].regionCode);
  return members.every((a,i)=>members.slice(i+1).every(b=>distanceKm(a,b)<=Math.min(a.radiusKm,b.radiusKm)));
}
