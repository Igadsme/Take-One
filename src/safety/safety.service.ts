import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { atomic, DB, invalidateDuos } from '../common/policy';
import { randomUUID } from 'node:crypto';
async function disable(tx:DB,id:string,status:'DEACTIVATED'|'SUSPENDED'|'DELETED') {
  await tx.user.update({where:{id},data:{status,activeDuoId:null}});
  await tx.session.updateMany({where:{userId:id,revokedAt:null},data:{revokedAt:new Date()}});
  const duos=await tx.duo.findMany({where:{members:{some:{userId:id}}},select:{id:true}});
  await invalidateDuos(tx,duos.map(d=>d.id));
  await tx.activity.updateMany({where:{status:{in:['PENDING','ACTIVE']},members:{some:{userId:id}}},data:{status:'CANCELLED'}});
}
@Injectable()
export class SafetyService {
 constructor(private readonly db:PrismaService){}
 async block(actor:string,target:string){
  if(actor===target)throw new BadRequestException('Cannot block yourself');
  return atomic(this.db,async tx=>{
   if(!await tx.user.findUnique({where:{id:target},select:{id:true}}))throw new NotFoundException();
   await tx.block.upsert({where:{blockerId_blockedId:{blockerId:actor,blockedId:target}},create:{blockerId:actor,blockedId:target},update:{}});
   await tx.friendship.deleteMany({where:{OR:[{senderId:actor,receiverId:target},{senderId:target,receiverId:actor}]}});
   const shared=await tx.duo.findMany({where:{AND:[{members:{some:{userId:actor}}},{members:{some:{userId:target}}}]},select:{id:true}});
   await invalidateDuos(tx,shared.map(d=>d.id));
   const between={OR:[{duoA:{members:{some:{userId:actor}}},duoB:{members:{some:{userId:target}}}},{duoA:{members:{some:{userId:target}}},duoB:{members:{some:{userId:actor}}}}]};
   await tx.matchProposal.updateMany({where:{...between,status:{in:['PENDING','VOTING']}},data:{status:'INVALIDATED'}});
   await tx.match.updateMany({where:{endedAt:null,proposal:between},data:{endedAt:new Date()}});
   await tx.activity.updateMany({where:{status:{in:['PENDING','ACTIVE']},AND:[{members:{some:{userId:actor}}},{members:{some:{userId:target}}}]},data:{status:'CANCELLED'}});
   return {blocked:true};
  });
 }
 async unblock(actor:string,target:string){await this.db.block.deleteMany({where:{blockerId:actor,blockedId:target}});return {blocked:false};}
 blocks(actor:string){return this.db.block.findMany({where:{blockerId:actor},select:{blockedId:true,createdAt:true}});}
 async report(actor:string,target:string,reason:string){
  if(actor===target||!reason.trim())throw new BadRequestException('Invalid report');
  if(!await this.db.user.findUnique({where:{id:target},select:{id:true}}))throw new NotFoundException();
  const report=await this.db.report.create({data:{reporterId:actor,targetId:target,reason}});return {id:report.id,status:report.status};
 }
 deactivate(actor:string){return atomic(this.db,async tx=>{await disable(tx,actor,'DEACTIVATED');return {status:'DEACTIVATED'};});}
 async remove(actor:string){return atomic(this.db,async tx=>{
  await disable(tx,actor,'DELETED');const key=randomUUID();
  await tx.userProfile.deleteMany({where:{userId:actor}});
  await tx.accountToken.deleteMany({where:{userId:actor}});
  await tx.notification.deleteMany({where:{userId:actor}});
  await tx.device.deleteMany({where:{userId:actor}});
  const media=await tx.media.findMany({where:{ownerId:actor},select:{id:true,key:true}});
  for(const item of media)await tx.job.upsert({where:{dedupeKey:'media-delete:'+item.id},create:{kind:'DELETE_MEDIA',payload:{key:item.key},dedupeKey:'media-delete:'+item.id},update:{}});
  await tx.message.updateMany({where:{senderId:actor},data:{mediaId:null}});
  await tx.media.deleteMany({where:{ownerId:actor}});
  await tx.friendship.deleteMany({where:{OR:[{senderId:actor},{receiverId:actor}]}});
  await tx.message.updateMany({where:{senderId:actor},data:{text:'',deletedAt:new Date()}});
  await tx.user.update({where:{id:actor},data:{email:key+'@deleted.invalid',username:'deleted_'+key,displayName:'Deleted user',passwordHash:'!',dateOfBirth:new Date('1900-01-01'),emailVerifiedAt:null}});
  return {status:'DELETED'};
 });}
 async export(actor:string){
  const user=await this.db.user.findUnique({where:{id:actor},select:{id:true,email:true,username:true,displayName:true,dateOfBirth:true,createdAt:true,profile:true}});
  const [messages,votes,activities,blocks]=await Promise.all([this.db.message.findMany({where:{senderId:actor},select:{id:true,text:true,createdAt:true,conversationId:true}}),this.db.matchVote.findMany({where:{userId:actor}}),this.db.activityMember.findMany({where:{userId:actor}}),this.blocks(actor)]);
  return {user,messages,votes,activities,blocks};
 }
 private async admin(tx:DB,id:string){if(!await tx.user.findFirst({where:{id,role:'ADMIN',status:'ACTIVE'},select:{id:true}}))throw new ForbiddenException();}
 async reports(actor:string){await this.admin(this.db,actor);return this.db.report.findMany({where:{status:'OPEN'},orderBy:{createdAt:'asc'},take:100});}
 async resolve(actor:string,id:string,suspend:boolean){return atomic(this.db,async tx=>{
  await this.admin(tx,actor);const report=await tx.report.findUnique({where:{id}});
  if(!report||report.status!=='OPEN')throw new NotFoundException();
  if(suspend){if(actor===report.targetId)throw new ForbiddenException();await disable(tx,report.targetId,'SUSPENDED');}
  await tx.report.update({where:{id},data:{status:'RESOLVED'}});
  await tx.auditEvent.create({data:{actorId:actor,targetId:report.targetId,action:suspend?'SUSPEND':'RESOLVE_REPORT'}});
  return {resolved:true};
 });}
}
