import { BadRequestException, ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CLEAR_AVAILABILITY } from '../social/duo-location';
import { atomic, invalidateDuos, invalidatePendingDuos } from '../common/policy';
import {deleteMedia} from '../media/media-cleanup';
import {isUUID} from 'class-validator';
@Injectable()
export class OperationsService implements OnModuleInit,OnModuleDestroy{
 private timer?:NodeJS.Timeout;
 private running=false;
 private readonly logger=new Logger(OperationsService.name);
 constructor(private readonly db:PrismaService){}
 onModuleInit(){this.timer=setInterval(()=>{void this.tick().catch(()=>this.logger.error('Expiration sweep failed'));},30000);this.timer.unref();}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 async tick(){
  if(this.running)return;this.running=true;
  try{await atomic(this.db,async tx=>{
   const now=new Date();
   const expired=await tx.duo.findMany({where:{status:'PENDING',inviteExpiresAt:{lte:now}},select:{id:true},take:100});
   await invalidateDuos(tx,expired.map(d=>d.id),'EXPIRED');
   await tx.matchProposal.updateMany({where:{status:{in:['PENDING','VOTING']},expiresAt:{lte:now}},data:{status:'EXPIRED',finalizedAt:now}});
   const windows=await tx.duoMember.findMany({where:{availableUntil:{lte:now}},select:{duoId:true},distinct:['duoId']});
   await tx.duoMember.updateMany({where:{availableUntil:{lte:now}},data:CLEAR_AVAILABILITY});
   await invalidatePendingDuos(tx,windows.map(w=>w.duoId));
   await tx.activity.updateMany({where:{status:{in:['PENDING','ACTIVE']},expiresAt:{lte:now}},data:{status:'EXPIRED'}});
   await tx.accountToken.deleteMany({where:{expiresAt:{lt:new Date(now.getTime()-86400000)}}});
   await tx.identityThrottle.deleteMany({where:{expiresAt:{lte:now}}});
   // Bounded orphan retirement; serialize against message attachment and account/photo deletion.
   const stale=await tx.media.findMany({where:{purpose:'CHAT',message:null,createdAt:{lt:new Date(+now-86400000)}},select:{id:true},take:100});
   for(const media of stale)await deleteMedia(tx,media.id);
   // Technical retention only; no automatic deletion of users' messages, memories or reports.
   const retention=new Date(+now-30*86400000);
   await tx.session.deleteMany({where:{expiresAt:{lt:retention}}});
   await tx.job.deleteMany({where:{state:'DONE',updatedAt:{lt:retention}}});
   // Stop old reminder jobs early after expiry, cancellation, or safety invalidation.
   await tx.$executeRaw`UPDATE "Job" j SET state='DONE',"lockedUntil"=NULL,"updatedAt"=now() WHERE j.kind='MISSION_REMINDER'
     AND j.state='PENDING' AND NOT EXISTS (SELECT 1 FROM "Activity" a WHERE a.id::text=j.payload->>'activityId'
     AND a.status='ACTIVE' AND a."expiresAt">now() AND a."scheduledAt">now() AND a.revision::text=j.payload->>'revision')`;
  });}finally{this.running=false;}
 }
 async preferences(userId:string,enabled:boolean){await this.db.user.update({where:{id:userId},data:{pushEnabled:enabled}});return {pushEnabled:enabled};}
 async device(userId:string,token:string,platform:string){return atomic(this.db,async tx=>{
  const existing=await tx.device.findUnique({where:{token}});
  if(existing&&existing.userId!==userId)throw new ConflictException('Device already registered');
  const row=await tx.device.upsert({where:{token},create:{userId,token,platform},update:{platform}});return {id:row.id,platform:row.platform};
 });}
 async removeDevice(userId:string,id:string){await this.db.device.deleteMany({where:{id,userId}});return {removed:true};}
 notifications(userId:string){return this.db.notification.findMany({where:{userId},select:{id:true,kind:true,payload:true,createdAt:true,readAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:100});}
 async page(userId:string,after?:string){
  if(after!==undefined&&!isUUID(after))throw new BadRequestException('Invalid cursor');
  const cursor=after?await this.db.notification.findFirst({where:{id:after,userId},select:{id:true,createdAt:true}}):null;
  if(after&&!cursor)throw new BadRequestException('Invalid cursor');
  const rows=await this.db.notification.findMany({where:{userId,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},select:{id:true,kind:true,payload:true,createdAt:true,readAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:51});
  return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
 }
 async readAll(userId:string){const result=await this.db.notification.updateMany({where:{userId,readAt:null},data:{readAt:new Date()}});return {updated:result.count};}
 async read(userId:string,id:string){await this.db.notification.updateMany({where:{id,userId,readAt:null},data:{readAt:new Date()}});return {read:true};}
 async unread(userId:string){return {count:await this.db.notification.count({where:{userId,readAt:null}})};}
}
