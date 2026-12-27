import {ForbiddenException,Injectable,Logger,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {PrismaService} from '../prisma.service';
import {Job} from '@prisma/client';
import {S3Client,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {z} from 'zod';
import {emailSettings,emailPayload,openToken} from '../auth/email-outbox';
import {atomic,allowed} from '../common/policy';
import {deliverMissionReminder,reminderPayload} from '../activities/mission-reminders';
import {pushSettings} from './push-config';
@Injectable()
export class JobService implements OnModuleInit,OnModuleDestroy{
 private timer?:NodeJS.Timeout;private running=false;private logger=new Logger(JobService.name);
 constructor(private readonly db:PrismaService){}
 onModuleInit(){this.timer=setInterval(()=>{void this.tick().catch(()=>this.logger.error('Job poll failed'));},5000);this.timer.unref();}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){
  if(this.running)return;this.running=true;
  try{
   // Exhausted leases must not be reclaimed forever after a worker crash.
   await this.db.$executeRaw`UPDATE "Job" SET state='DEAD',"lockedUntil"=NULL,"updatedAt"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
    payload=CASE WHEN kind='ACCOUNT_EMAIL' THEN '{}'::jsonb ELSE payload END
    WHERE state='RUNNING' AND "lockedUntil"<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AND attempts>=5`;
   for(let i=0;i<10;i++){
    const claimed=await this.db.$queryRaw<Job[]>`UPDATE "Job" SET "state"='RUNNING',"attempts"="attempts"+1,"updatedAt"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),"lockedUntil"=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')+interval '60 seconds'
     WHERE "id"=(SELECT "id" FROM "Job" WHERE attempts<5 AND (("state"='PENDING' AND "runAt"<=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) OR ("state"='RUNNING' AND "lockedUntil"<(CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))) ORDER BY "runAt",id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
    const job=claimed[0];if(!job)break;
    try{await this.run(job);await this.db.job.updateMany({where:{id:job.id,state:'RUNNING',attempts:job.attempts,lockedUntil:job.lockedUntil},data:{state:'DONE',lockedUntil:null,...(job.kind==='ACCOUNT_EMAIL'?{payload:{}}:{})}});}
    catch{const dead=job.attempts>=5;await this.db.job.updateMany({where:{id:job.id,state:'RUNNING',attempts:job.attempts,lockedUntil:job.lockedUntil},data:{state:dead?'DEAD':'PENDING',lockedUntil:null,...(dead&&job.kind==='ACCOUNT_EMAIL'?{payload:{}}:{}),runAt:new Date(Date.now()+Math.min(3600000,10000*2**job.attempts))}});if(dead)this.logger.error('Job moved to dead-letter state');}
   }
  }finally{this.running=false;}
 }
 private async run(job:Job){
  if(job.kind==='ACCOUNT_EMAIL'){
   const {tokenId,sealed}=emailPayload.parse(job.payload);
   const row=await this.db.accountToken.findUnique({where:{id:tokenId},include:{user:{select:{email:true,status:true,emailVerifiedAt:true}}}});
   if(!row||row.usedAt||row.expiresAt<=new Date()||row.user.status!=='ACTIVE'||(row.purpose==='VERIFY'&&row.user.emailVerifiedAt))return;
   const cfg=emailSettings(),token=openToken(sealed,tokenId,cfg.key);
   const res=await fetch(cfg.url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.secret,'Idempotency-Key':job.id},body:JSON.stringify({email:row.user.email,purpose:row.purpose,token,expiresAt:row.expiresAt}),signal:AbortSignal.timeout(15000)});
   if(!res.ok)throw new Error('Email provider rejected');return;
  }
  if(job.kind==='MISSION_REMINDER'){await atomic(this.db,async tx=>deliverMissionReminder(tx,job.payload));return;}
  if(job.kind==='DELETE_MEDIA'){
   const {key}=z.object({key:z.string().startsWith('private/')}).parse(job.payload);
   if(await this.db.media.findUnique({where:{key},select:{id:true}}))return; // a completed upload owns this key
   const bucket=process.env.S3_BUCKET,region=process.env.S3_REGION;
   if(!bucket||!region)throw new Error('Storage unavailable');
   const client=new S3Client({region,endpoint:process.env.S3_ENDPOINT,forcePathStyle:!!process.env.S3_ENDPOINT});
   try{await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(20000)});}finally{client.destroy();}return;
  }
  if(job.kind==='PUSH'){
   const {notificationId}=z.object({notificationId:z.string().uuid()}).parse(job.payload);
   const row=await this.db.notification.findUnique({where:{id:notificationId},include:{user:{include:{devices:true}}}});
   if(!row||row.user.status!=='ACTIVE'||!row.user.pushEnabled||!row.user.devices.length)return;
   if(row.kind==='MISSION_REMINDER'){
    const p=reminderPayload.safeParse(row.payload);if(!p.success)return;
    const a=await this.db.activity.findUnique({where:{id:p.data.activityId},include:{members:true}});
    if(!a||a.status!=='ACTIVE'||a.revision!==p.data.revision||!a.scheduledAt||a.scheduledAt<=new Date()||a.expiresAt<=new Date()||!a.members.some(m=>m.userId===row.userId&&m.response==='ACCEPTED'))return;
    try{await allowed(this.db,a.members.map(m=>m.userId));}catch(e){if(e instanceof ForbiddenException)return;throw e;}
   }
   const {url,secret}=pushSettings();
   const res=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret,'Idempotency-Key':job.id},body:JSON.stringify({tokens:row.user.devices.map(d=>({token:d.token,platform:d.platform})),notificationId:row.id,kind:row.kind}),signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw new Error('Push provider rejected');return;
  }
  throw new Error('Unknown job kind');
 }
}
