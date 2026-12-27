import { createHmac } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { loadConfig } from '../config';

/** Fixed-window per-identity control shared by all application instances. Raw email addresses are never stored. */
export async function permitIdentity(db:PrismaService,scope:string,identity:string,limit:number,windowMs:number,now=Date.now()){
 const start=Math.floor(now/windowMs)*windowMs;
 const key=createHmac('sha256',loadConfig().JWT_SECRET).update(scope+'\0'+identity.trim().toLowerCase()+'\0'+start).digest('hex');
 const expiresAt=new Date(start+windowMs);
 const row=await db.identityThrottle.upsert({where:{key},create:{key,expiresAt},update:{attempts:{increment:1}},select:{attempts:true}});
 return row.attempts<=limit;
}
