import {Injectable,Logger,OnModuleInit,OnModuleDestroy} from '@nestjs/common';
import {PrismaService} from '../prisma.service';
import {Job} from '@prisma/client';
import {S3Client,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {z} from 'zod';
@Injectable()
export class JobService implements OnModuleInit,OnModuleDestroy{
 private timer?:NodeJS.Timeout;private running=false;private logger=new Logger(JobService.name);
 constructor(private readonly db:PrismaService){}
 onModuleInit(){this.timer=setInterval(()=>{void this.tick().catch(()=>this.logger.error('Job poll failed'));},5000);this.timer.unref();}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){
  if(this.running)return;this.running=true;
  try{
   const claimed=await this.db.$queryRaw<Job[]>`UPDATE "Job" SET "state"='RUNNING',"attempts"="attempts"+1,"lockedUntil"=CURRENT_TIMESTAMP+interval '60 seconds'
     WHERE "id"=(SELECT "id" FROM "Job" WHERE ("state"='PENDING' AND "runAt"<=CURRENT_TIMESTAMP) OR ("state"='RUNNING' AND "lockedUntil"<CURRENT_TIMESTAMP) ORDER BY "runAt" LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
   for(const job of claimed){
    try{await this.run(job);await this.db.job.updateMany({where:{id:job.id,state:'RUNNING',attempts:job.attempts},data:{state:'DONE',lockedUntil:null}});}
    catch{const dead=job.attempts>=5;await this.db.job.updateMany({where:{id:job.id,state:'RUNNING',attempts:job.attempts},data:{state:dead?'DEAD':'PENDING',lockedUntil:null,runAt:new Date(Date.now()+Math.min(3600000,10000*2**job.attempts))}});if(dead)this.logger.error('Job moved to dead-letter state');}
   }
  }finally{this.running=false;}
 }
 private async run(job:Job){
  if(job.kind==='DELETE_MEDIA'){
   const {key}=z.object({key:z.string().startsWith('private/')}).parse(job.payload);
   const bucket=process.env.S3_BUCKET,region=process.env.S3_REGION;
   if(!bucket||!region)throw new Error('Storage unavailable');
   const client=new S3Client({region,endpoint:process.env.S3_ENDPOINT,forcePathStyle:!!process.env.S3_ENDPOINT});
   await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(20000)});return;
  }
  if(job.kind==='PUSH'){
   const {notificationId}=z.object({notificationId:z.string().uuid()}).parse(job.payload);
   const row=await this.db.notification.findUnique({where:{id:notificationId},include:{user:{include:{devices:true}}}});
   if(!row||row.user.status!=='ACTIVE'||!row.user.pushEnabled||!row.user.devices.length)return;
   const url=process.env.PUSH_WEBHOOK_URL,key=process.env.PUSH_WEBHOOK_TOKEN;
   if(!url?.startsWith('https://')||!key)throw new Error('Push unavailable');
   const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key,'Idempotency-Key':job.id},body:JSON.stringify({tokens:row.user.devices.map(d=>({token:d.token,platform:d.platform})),notificationId:row.id,kind:row.kind}),signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw new Error('Push provider rejected');return;
  }
  throw new Error('Unknown job kind');
 }
}
