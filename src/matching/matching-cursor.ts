import {BadRequestException} from '@nestjs/common';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {loadConfig} from '../config';

export const DISCOVERY_CURSOR_TTL=15*60000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Position={score:number;id:string};
type Payload=Position & {v:1;viewer:string;duo:string;exp:number};
const sign=(body:string,secret:string)=>createHmac('sha256',secret).update('take-one:discovery:v1:'+body).digest();
export function encodeDiscoveryCursor(viewer:string,duo:string,pos:Position,now=Date.now(),secret=loadConfig().JWT_SECRET){
 const payload:Payload={v:1,viewer,duo,score:pos.score,id:pos.id,exp:now+DISCOVERY_CURSOR_TTL};
 const body=Buffer.from(JSON.stringify(payload)).toString('base64url');
 return body+'.'+sign(body,secret).toString('base64url');
}
export function decodeDiscoveryCursor(raw:string,viewer:string,duo:string,now=Date.now(),secret=loadConfig().JWT_SECRET):Position {
 try{
  if(typeof raw!=='string'||raw.length>1024||! /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw))throw new Error();
  const [body,mac]=raw.split('.'),actual=Buffer.from(mac,'base64url'),expected=sign(body,secret);
  if(actual.length!==expected.length||actual.toString('base64url')!==mac||!timingSafeEqual(actual,expected))throw new Error();
  const p=JSON.parse(Buffer.from(body,'base64url').toString('utf8')) as Payload;
  if(p.v!==1||p.viewer!==viewer||p.duo!==duo||!uuid.test(p.id)||!Number.isInteger(p.score)||p.score<0||p.score>100||
     !Number.isSafeInteger(p.exp)||p.exp<=now||p.exp>now+DISCOVERY_CURSOR_TTL)throw new Error();
  return {score:p.score,id:p.id};
 }catch{throw new BadRequestException('Invalid or expired discovery cursor');}
}
export function pageLimit(value:number,max:number){
 if(!Number.isSafeInteger(value)||value<1||value>max)throw new BadRequestException('Invalid page limit');
 return value;
}
