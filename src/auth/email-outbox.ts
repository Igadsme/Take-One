import { createCipheriv,createDecipheriv,randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import {z} from 'zod';

export const emailPayload=z.object({tokenId:z.string().uuid(),sealed:z.string().min(10).max(2048)}).strict();
export function emailSettings(env:NodeJS.ProcessEnv=process.env){
 const url=env.EMAIL_WEBHOOK_URL,secret=env.EMAIL_WEBHOOK_TOKEN,encoded=env.EMAIL_OUTBOX_KEY;
 if(!url||!secret||!encoded)throw new ServiceUnavailableException('Email delivery not configured');
 let parsed:URL;
 try{parsed=new URL(url);}catch{throw new ServiceUnavailableException('Email delivery not configured');}
 const testLoopback=env.NODE_ENV==='test'&&parsed.protocol==='http:'&&parsed.hostname==='127.0.0.1';
 const key=Buffer.from(encoded,'base64');
 if((parsed.protocol!=='https:'&&!testLoopback)||parsed.username||parsed.password||key.length!==32||secret.length<16)throw new ServiceUnavailableException('Email delivery not configured');
 return {url:parsed.toString(),secret,key};
}
export function sealToken(token:string,id:string,key:Buffer){
 const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(id));
 return Buffer.concat([iv,cipher.update(token,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url');
}
export function openToken(sealed:string,id:string,key:Buffer){
 const b=Buffer.from(sealed,'base64url');
 if(b.length<29)throw new Error('Invalid encrypted email job');
 const decipher=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));decipher.setAAD(Buffer.from(id));decipher.setAuthTag(b.subarray(b.length-16));
 return Buffer.concat([decipher.update(b.subarray(12,b.length-16)),decipher.final()]).toString();
}
