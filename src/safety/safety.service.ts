import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { atomic, DB, invalidateDuos, visible } from '../common/policy';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {deleteMedia} from '../media/media.service';
import {CLEAR_AVAILABILITY} from '../social/duo-location';
import {permitIdentity} from '../auth/identity-throttle';
type SubjectKind='USER'|'MESSAGE'|'MEDIA';
type Resolution='DISMISS'|'REMOVE_CONTENT'|'SUSPEND';
async function disable(tx:DB,id:string,status:'DEACTIVATED'|'SUSPENDED'|'DELETED') {
 await tx.user.update({where:{id},data:{status,activeDuoId:null,pushEnabled:false}});
 await tx.session.updateMany({where:{userId:id,revokedAt:null},data:{revokedAt:new Date()}});
 await tx.accountToken.updateMany({where:{userId:id,usedAt:null},data:{usedAt:new Date()}});
 await tx.device.deleteMany({where:{userId:id}});
 await tx.friendship.deleteMany({where:{status:'PENDING',OR:[{senderId:id},{receiverId:id}]}});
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
   await tx.matchProposal.updateMany({where:{...between,status:{in:['PENDING','VOTING']}},data:{status:'INVALIDATED',finalizedAt:new Date()}});
   await tx.match.updateMany({where:{endedAt:null,proposal:between},data:{endedAt:new Date()}});
   await tx.activity.updateMany({where:{status:{in:['PENDING','ACTIVE']},AND:[{members:{some:{userId:actor}}},{members:{some:{userId:target}}}]},data:{status:'CANCELLED'}});
   return {blocked:true};
  });
 }
 async unblock(actor:string,target:string){await this.db.block.deleteMany({where:{blockerId:actor,blockedId:target}});return {blocked:false};}
 blocks(actor:string){return this.db.block.findMany({where:{blockerId:actor},select:{blockedId:true,createdAt:true},orderBy:{createdAt:'desc'},take:1000});}
 async report(actor:string,target:string,reason:string,subjectKind:SubjectKind='USER',subjectId?:string){
  if(actor===target||reason.trim().length<3||reason.length>1000||!['USER','MESSAGE','MEDIA'].includes(subjectKind)||(subjectKind==='USER'?!!subjectId:!subjectId))throw new BadRequestException('Invalid report');
  return atomic(this.db,async tx=>{
   if(!await tx.user.findUnique({where:{id:target},select:{id:true}}))throw new NotFoundException('Report subject unavailable');
   if(subjectKind==='MESSAGE'){
    // Allow past conversation members to report harmful content even after a block/unmatch; never return content to them here.
    if(!await tx.message.findFirst({where:{id:subjectId,senderId:target,conversation:{members:{some:{userId:actor}}}},select:{id:true}}))throw new NotFoundException('Report subject unavailable');
   }
   if(subjectKind==='MEDIA'){
    const media=await tx.media.findFirst({where:{id:subjectId,ownerId:target},include:{owner:{include:{profile:true}},message:{include:{conversation:{include:{members:true}}}}}});
    if(!media||!(media.message?.conversation.members.some(m=>m.userId===actor)||(media.purpose==='PROFILE'&&media.owner.profile?.photoKey===media.key&&await visible(tx,actor,media.owner))))throw new NotFoundException('Report subject unavailable');
   }
   const existing=await tx.report.findFirst({where:{reporterId:actor,targetId:target,subjectKind,subjectId:subjectId??null,status:'OPEN'}});
   if(existing)return {id:existing.id,status:existing.status};
   const report=await tx.report.create({data:{reporterId:actor,targetId:target,reason:reason.trim(),subjectKind,subjectId}});return {id:report.id,status:report.status};
  });
 }
 private async passwordProof(actor:string,password:string){
  if(typeof password!=='string'||password.length>128||!await permitIdentity(this.db,'account-sensitive',actor,5,15*60000))throw new UnauthorizedException('Invalid credentials');
  const user=await this.db.user.findFirst({where:{id:actor,status:'ACTIVE'},select:{passwordHash:true}});
  if(!user||!await argon2.verify(user.passwordHash,password).catch(()=>false))throw new UnauthorizedException('Invalid credentials');
  return user.passwordHash;
 }
 private async recheck(tx:DB,actor:string,proof:string){
  if(!await tx.user.findFirst({where:{id:actor,status:'ACTIVE',passwordHash:proof},select:{id:true}}))throw new UnauthorizedException('Account changed; authenticate again');
 }
 async deactivate(actor:string,password:string){
  const proof=await this.passwordProof(actor,password);
  return atomic(this.db,async tx=>{await this.recheck(tx,actor,proof);await disable(tx,actor,'DEACTIVATED');return {status:'DEACTIVATED'};});
 }
 async remove(actor:string,password:string){
  const proof=await this.passwordProof(actor,password);
  return atomic(this.db,async tx=>{
   await this.recheck(tx,actor,proof);await disable(tx,actor,'DELETED');const key=randomUUID();
   const ownTokens=await tx.accountToken.findMany({where:{userId:actor},select:{id:true}});
   await tx.job.updateMany({where:{dedupeKey:{in:ownTokens.map(t=>'account-email:'+t.id)},state:{in:['PENDING','RUNNING']}},data:{state:'DONE',lockedUntil:null,payload:{}}});
   await tx.accountToken.deleteMany({where:{userId:actor}});
   await tx.notification.deleteMany({where:{userId:actor}});
   await tx.refreshReplay.deleteMany({where:{session:{userId:actor}}});
   await tx.session.deleteMany({where:{userId:actor}});
   const media=await tx.media.findMany({where:{ownerId:actor},select:{id:true}});
   for(const item of media)await deleteMedia(tx,item.id);
   await tx.userProfile.deleteMany({where:{userId:actor}});
   await tx.friendship.deleteMany({where:{OR:[{senderId:actor},{receiverId:actor}]}});
   await tx.block.deleteMany({where:{OR:[{blockerId:actor},{blockedId:actor}]}});
   await tx.message.updateMany({where:{senderId:actor},data:{text:'',mediaId:null,deletedAt:new Date()}});
   await tx.matchVote.deleteMany({where:{userId:actor}});
   await tx.pollVote.deleteMany({where:{userId:actor}});
   await tx.activityMember.updateMany({where:{userId:actor},data:{feedback:null}});
   await tx.memory.deleteMany({where:{userId:actor}});
   await tx.activityTask.deleteMany({where:{assigneeId:actor}});
   await tx.activity.updateMany({where:{ownerId:actor},data:{title:'Deleted activity',place:null,scheduledAt:null}});
   await tx.duoMember.updateMany({where:{userId:actor},data:CLEAR_AVAILABILITY});
   await tx.user.update({where:{id:actor},data:{email:key+'@deleted.invalid',username:'deleted_'+key,displayName:'Deleted user',passwordHash:'!',dateOfBirth:new Date('1900-01-01'),emailVerifiedAt:null,role:'USER'}});
   return {status:'DELETED'};
  });
 }
 async export(actor:string,offset=0,limit=100){
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)throw new BadRequestException('Invalid export pagination');
  const user=await this.db.user.findUnique({where:{id:actor},select:{id:true,email:true,username:true,displayName:true,dateOfBirth:true,createdAt:true,emailVerifiedAt:true,status:true,pushEnabled:true,profile:{select:{bio:true,interests:true,timezone:true,radiusKm:true,isIncognito:true,visibility:true}}}});
  if(!user||user.status!=='ACTIVE')throw new NotFoundException();
  const page={skip:offset,take:limit+1};
  const data={
   messages:await this.db.message.findMany({where:{senderId:actor},select:{id:true,text:true,createdAt:true,deletedAt:true,conversationId:true,mediaId:true},orderBy:{id:'asc'},...page}),
   matchParticipants:await this.db.matchParticipant.findMany({where:{userId:actor},select:{proposalId:true,userId:true},orderBy:{proposalId:'asc'},...page}),
   votes:await this.db.matchVote.findMany({where:{userId:actor},orderBy:{proposalId:'asc'},...page}),
   activities:await this.db.activityMember.findMany({where:{userId:actor},orderBy:{activityId:'asc'},...page}),
   blocks:await this.db.block.findMany({where:{blockerId:actor},select:{blockedId:true,createdAt:true},orderBy:{blockedId:'asc'},...page}),
   friendships:await this.db.friendship.findMany({where:{OR:[{senderId:actor},{receiverId:actor}]},orderBy:{id:'asc'},...page}),
   duos:await this.db.duoMember.findMany({where:{userId:actor},orderBy:{duoId:'asc'},...page}),
   reports:await this.db.report.findMany({where:{reporterId:actor},select:{id:true,targetId:true,reason:true,subjectKind:true,subjectId:true,status:true,createdAt:true},orderBy:{id:'asc'},...page}),
   notifications:await this.db.notification.findMany({where:{userId:actor},select:{id:true,kind:true,payload:true,createdAt:true,readAt:true},orderBy:{id:'asc'},...page}),
   pollVotes:await this.db.pollVote.findMany({where:{userId:actor},orderBy:{pollId:'asc'},...page}),
   media:await this.db.media.findMany({where:{ownerId:actor},select:{id:true,mime:true,size:true,purpose:true,createdAt:true},orderBy:{id:'asc'},...page}),
   memories:await this.db.memory.findMany({where:{userId:actor},orderBy:{id:'asc'},...page}),
   conversationMemberships:await this.db.conversationMember.findMany({where:{userId:actor},orderBy:{conversationId:'asc'},...page}),
   tasks:await this.db.activityTask.findMany({where:{assigneeId:actor},orderBy:{id:'asc'},...page}),
   devices:await this.db.device.findMany({where:{userId:actor},select:{id:true,platform:true,createdAt:true},orderBy:{id:'asc'},...page}),
   ownedActivities:await this.db.activity.findMany({where:{ownerId:actor},select:{id:true,mode:true,title:true,status:true,scheduledAt:true,place:true,createdAt:true,completedAt:true,revision:true},orderBy:{id:'asc'},...page}),
   sessions:await this.db.session.findMany({where:{userId:actor},select:{id:true,deviceName:true,createdAt:true,expiresAt:true,revokedAt:true},orderBy:{id:'asc'},...page}),
  };
  const paged=Object.fromEntries(Object.entries(data).map(([k,v])=>[k,v.slice(0,limit)])) as {[K in keyof typeof data]:(typeof data)[K]};
  return {user,...paged,nextOffset:Object.values(data).some(rows=>rows.length>limit)?offset+limit:null};
 }
 async myReports(actor:string){return this.db.report.findMany({where:{reporterId:actor},select:{id:true,status:true,subjectKind:true,createdAt:true,resolvedAt:true},orderBy:{createdAt:'desc'},take:100});}
 private async admin(tx:DB,id:string){if(!await tx.user.findFirst({where:{id,role:'ADMIN',status:'ACTIVE'},select:{id:true}}))throw new ForbiddenException();}
 async reports(actor:string){await this.admin(this.db,actor);return this.db.report.findMany({where:{status:'OPEN'},orderBy:{createdAt:'asc'},take:100});}
 async reportDetail(actor:string,id:string){
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);
   const report=await tx.report.findUnique({where:{id}});
   if(!report)throw new NotFoundException();
   const message=report.subjectKind==='MESSAGE'&&report.subjectId?await tx.message.findFirst({where:{id:report.subjectId,senderId:report.targetId},select:{id:true,text:true,createdAt:true,deletedAt:true,mediaId:true}}):null;
   const media=report.subjectKind==='MEDIA'&&report.subjectId?await tx.media.findFirst({where:{id:report.subjectId,ownerId:report.targetId},select:{id:true,mime:true,size:true,purpose:true}}):null;
   await tx.auditEvent.create({data:{actorId:actor,targetId:report.targetId,action:'REVIEW_REPORT'}});
   return {report,message,media};
  });
 }
 async resolve(actor:string,id:string,resolution:Resolution|boolean){
  const action=typeof resolution==='boolean'?(resolution?'SUSPEND':'DISMISS'):resolution;
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);const report=await tx.report.findUnique({where:{id}});
   if(!report||report.status!=='OPEN')throw new NotFoundException();
   if(action==='SUSPEND'){if(actor===report.targetId)throw new ForbiddenException();await disable(tx,report.targetId,'SUSPENDED');}
   else if(action==='REMOVE_CONTENT'){
    if(report.subjectKind==='USER'||!report.subjectId)throw new BadRequestException('Report has no content');
    if(report.subjectKind==='MESSAGE'){
     const message=await tx.message.findUnique({where:{id:report.subjectId}});
     if(message&&message.senderId===report.targetId){if(message.mediaId)await deleteMedia(tx,message.mediaId);await tx.message.update({where:{id:message.id},data:{text:'',deletedAt:new Date(),mediaId:null}});}
    }else{
     const media=await tx.media.findUnique({where:{id:report.subjectId},include:{message:true}});
     if(media?.ownerId===report.targetId){await deleteMedia(tx,media.id);if(media.message&&!media.message.deletedAt)await tx.message.update({where:{id:media.message.id},data:{deletedAt:new Date(),text:'',mediaId:null}});}
    }
   }else if(action!=='DISMISS')throw new BadRequestException('Invalid resolution');
   await tx.report.update({where:{id},data:{status:'RESOLVED',resolution:action,resolvedAt:new Date()}});
   await tx.auditEvent.create({data:{actorId:actor,targetId:report.targetId,action:action==='SUSPEND'?'SUSPEND':action==='REMOVE_CONTENT'?'REMOVE_REPORTED_CONTENT':'RESOLVE_REPORT'}});
   return {resolved:true};
  });
 }
}
