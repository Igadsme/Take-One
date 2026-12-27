import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, duoMember, friends, notify } from '../common/policy';
import {Activity, ActivityMember} from '@prisma/client';
import {isUUID} from 'class-validator';
import {permitIdentity} from '../auth/identity-throttle';
import {emergencyPair,modeRole,plotTwist,validateMode} from './social-modes';
import {cancelMissionReminders,scheduleMissionReminders} from './mission-reminders';
export const MODES=['WINGMAN','SETUP','EMERGENCY_TWO_MAN','PLOT_TWIST','MISSION'] as const;
export type Mode=typeof MODES[number];
@Injectable()
export class ActivityService{
 constructor(private readonly db:PrismaService){}
 private async get(tx:DB,userId:string,id:string,accepted=false){
  const activity=await tx.activity.findUnique({where:{id},include:{members:true}});
  if(!activity||!activity.members.some(m=>m.userId===userId&&(!accepted||m.response==='ACCEPTED')))throw new NotFoundException('Activity unavailable');
  await allowed(tx,activity.members.map(m=>m.userId));return activity;
 }
 private coordination(a:{mode:string;status:string}){if(a.status!=='ACTIVE')throw new ConflictException('All participants must accept first');}
 private editable(a:{status:string;expiresAt:Date}){if(!['PENDING','ACTIVE'].includes(a.status)||a.expiresAt<=new Date())throw new ConflictException('Activity closed');}
 private async quota(userId:string,scope:string,limit:number){if(!await permitIdentity(this.db,'activity:'+scope,userId,limit,60000))throw new HttpException('Activity request limit reached',HttpStatus.TOO_MANY_REQUESTS);}
 private async connected(tx:DB,ownerId:string,id:string){
  return await friends(tx,ownerId,id)||!!await tx.conversation.count({where:{kind:'MATCH',match:{is:{endedAt:null}},AND:[{members:{some:{userId:ownerId}}},{members:{some:{userId:id}}}]}});
 }
 private project(a:Activity & {members:ActivityMember[]},userId:string){
  const own=a.members.find(m=>m.userId===userId)!;
  const status=['PENDING','ACTIVE'].includes(a.status)&&a.expiresAt<=new Date()?'EXPIRED':a.status;
  const shared=own.response==='ACCEPTED'&&['ACTIVE','COMPLETED'].includes(status);
  const privateSetup=a.mode==='SETUP'&&!shared&&a.ownerId!==userId;
  return {id:a.id,mode:a.mode,title:a.mode==='PLOT_TWIST'&&!shared?'Mystery activity':privateSetup?'Setup invitation':a.title,status,ownerId:a.ownerId,expiresAt:a.expiresAt,ownResponse:own.response,ownRole:own.role,
   scheduledAt:a.scheduledAt,revision:a.revision,completedAt:a.completedAt,place:shared||a.mode==='MISSION'&&['PENDING','ACTIVE'].includes(status)?a.place:null,
   members:a.members.filter(m=>!privateSetup||m.userId===userId||m.userId===a.ownerId).map(m=>({userId:m.userId,role:m.role,response:m.userId===userId||shared||a.ownerId===userId?m.response:undefined}))};
 }
 async create(ownerId:string,mode:Mode,title:string,invitees:string[],scheduledAt?:Date,place?:string){
  const ids=[...new Set([ownerId,...invitees])];
  if(ids.length<2||ids.length>8||ids.length!==invitees.length+1||!title.trim()||scheduledAt&&(!Number.isFinite(+scheduledAt)||scheduledAt<=new Date()||+scheduledAt>Date.now()+366*86400000))throw new BadRequestException('Invalid activity');
  validateMode(mode,ids.length);
  await this.quota(ownerId,'create',12);
  return atomic(this.db,async tx=>{
   await allowed(tx,ids);
   for(const id of invitees)if(!await this.connected(tx,ownerId,id))throw new ForbiddenException('Participant unavailable');
   if(mode==='WINGMAN'&&!await friends(tx,ownerId,invitees[0]))throw new ForbiddenException('Wingman must be an accepted friend');
   if(mode==='PLOT_TWIST'){title=plotTwist();place=undefined;}
   const expiresAt=new Date(Math.max(Date.now()+7*86400000,(scheduledAt?.getTime()??0)+86400000));
   const activity=await tx.activity.create({data:{ownerId,mode,title,scheduledAt,place,expiresAt,members:{create:ids.map((userId,i)=>({userId,role:modeRole(mode,i),response:userId===ownerId?'ACCEPTED':'PENDING'}))}},include:{members:true}});
   for(const id of invitees)await notify(tx,id,'ACTIVITY_INVITE',{id:activity.id,mode});
   return this.project(activity,ownerId);
  });
 }
 async emergencyDiscovery(userId:string,source:string,after?:string){
  if(after!==undefined&&!isUUID(after))throw new BadRequestException('Invalid cursor');
  await this.quota(userId,'emergency-discover',60);
  return atomic(this.db,async tx=>{
   await duoMember(tx,userId,source);
   const now=new Date(),since=new Date(+now-3600000);
   const rows=await tx.$queryRaw<{id:string;name:string}[]>`
    SELECT d.id,d.name FROM "Duo" d
    WHERE d.status='ACTIVE' AND d.id<>${source}::uuid
    AND (${after??null}::uuid IS NULL OR d.id>${after??null}::uuid)
    AND take_one_match_eligible(${source}::uuid,d.id,(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
    AND NOT EXISTS (SELECT 1 FROM "Activity" a WHERE a.mode='EMERGENCY_TWO_MAN' AND
      ((a."sourceDuoId"=${source}::uuid AND a."targetDuoId"=d.id) OR (a."targetDuoId"=${source}::uuid AND a."sourceDuoId"=d.id))
      AND ((a.status IN ('PENDING','ACTIVE') AND a."expiresAt">(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')) OR a."createdAt">(${since.toISOString()}::timestamptz AT TIME ZONE 'UTC')))
    ORDER BY d.id LIMIT 21`;
   return {items:rows.slice(0,20),nextCursor:rows.length>20?rows[19].id:null};
  });
 }
 async emergency(ownerId:string,source:string,target:string){
  await this.quota(ownerId,'emergency-create',6);
  return atomic(this.db,async tx=>{
   const pair=await emergencyPair(tx,ownerId,source,target),now=new Date();
   await tx.activity.updateMany({where:{pairKey:pair.pairKey,status:{in:['PENDING','ACTIVE']},expiresAt:{lte:now}},data:{status:'EXPIRED'}});
   if(await tx.activity.count({where:{pairKey:pair.pairKey,OR:[{status:{in:['PENDING','ACTIVE']}},{createdAt:{gt:new Date(+now-3600000)}}]}}))throw new ConflictException('Emergency invitation unavailable');
   const activity=await tx.activity.create({data:{ownerId,mode:'EMERGENCY_TWO_MAN',sourceDuoId:source,targetDuoId:target,pairKey:pair.pairKey,title:'Emergency 2-Man',expiresAt:new Date(+now+3600000),members:{create:pair.members.map(m=>({userId:m.userId,role:m.userId===ownerId?'ORGANIZER':m.duoId===source?'SOURCE_PARTNER':'TARGET_PARTNER',response:m.userId===ownerId?'ACCEPTED':'PENDING'}))}},include:{members:true}});
   for(const m of pair.members)if(m.userId!==ownerId)await notify(tx,m.userId,'ACTIVITY_INVITE',{id:activity.id,mode:activity.mode});
   return this.project(activity,ownerId);
  });
 }
 async list(userId:string){
  const list=await this.db.activity.findMany({where:{members:{some:{userId}}},include:{members:true},orderBy:{createdAt:'desc'},take:100});
  const result=[];
  for(const a of list){try{await allowed(this.db,a.members.map(m=>m.userId));result.push(this.project(a,userId));}catch{continue;}}
  return result;
 }
 async detail(userId:string,id:string){
  return atomic(this.db,async tx=>{
   const a=await this.get(tx,userId,id),projection=this.project(a,userId);
   const accepted=projection.ownResponse==='ACCEPTED'&&['ACTIVE','COMPLETED'].includes(projection.status);
   const polls=accepted?await tx.poll.findMany({where:{activityId:id},include:{votes:true},orderBy:{id:'asc'},take:50}):[];
   return {...projection,polls:polls.map(({votes,...p})=>({...p,ownChoice:votes.find(v=>v.userId===userId)?.choice??null,counts:p.options.map((_,i)=>votes.filter(v=>v.choice===i).length)})),tasks:accepted?await tx.activityTask.findMany({where:{activityId:id},orderBy:{id:'asc'},take:100}):[],ownFeedback:accepted?a.members.find(m=>m.userId===userId)?.feedback:null};
  });
 }
 async respond(userId:string,id:string,accept:boolean,revision?:number){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id);this.editable(a);const m=a.members.find(m=>m.userId===userId)!;
   if(accept&&(revision!==undefined&&revision!==a.revision||revision===undefined&&(a.revision>1||a.mode==='MISSION'&&a.scheduledAt)))throw new ConflictException('Refresh the invitation and accept its current revision');
   if(m.response!=='PENDING')throw new ConflictException('Invitation already answered');
   if(accept&&a.mode==='EMERGENCY_TWO_MAN'){
    if(!a.sourceDuoId||!a.targetDuoId)throw new ConflictException('Emergency invitation unavailable');
    const pair=await emergencyPair(tx,a.ownerId,a.sourceDuoId,a.targetDuoId);
    if(!pair.members.every(member=>a.members.some(existing=>existing.userId===member.userId)))throw new ForbiddenException('Duos unavailable');
   }else if(accept){
    for(const member of a.members)if(member.userId!==a.ownerId&&!await this.connected(tx,a.ownerId,member.userId))throw new ForbiddenException('Participant unavailable');
    const wingman=a.members.find(member=>member.role==='WINGMAN');
    if(wingman&&!await friends(tx,a.ownerId,wingman.userId))throw new ForbiddenException('Wingman unavailable');
   }
   await tx.activityMember.update({where:{activityId_userId:{activityId:id,userId}},data:{response:accept?'ACCEPTED':'DECLINED'}});
   const status=!accept?'CANCELLED':await tx.activityMember.count({where:{activityId:id,response:{not:'ACCEPTED'}}})===0?'ACTIVE':'PENDING';
   if(status!=='PENDING'){
    const updated=await tx.activity.update({where:{id},data:{status}});
    if(status==='ACTIVE')await scheduleMissionReminders(tx,updated);else await cancelMissionReminders(tx,id);
    for(const member of a.members)if(member.userId!==userId)await notify(tx,member.userId,status==='ACTIVE'?'ACTIVITY_ACTIVE':'ACTIVITY_CANCELLED',{id});
   }
   return {id,status};});
 }
 async transition(userId:string,id:string,status:'CANCELLED'|'COMPLETED'){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);
   if(status==='COMPLETED'&&(a.ownerId!==userId||a.status!=='ACTIVE'))throw new ForbiddenException();
   const updated=await tx.activity.update({where:{id},data:{status,...(status==='COMPLETED'?{completedAt:new Date()}:{} )}});
   await cancelMissionReminders(tx,id);
   await tx.poll.updateMany({where:{activityId:id,closedAt:null},data:{closedAt:new Date()}});
   for(const member of a.members)if(status==='COMPLETED'||member.userId!==userId)await notify(tx,member.userId,status==='COMPLETED'?'ACTIVITY_COMPLETED':'ACTIVITY_CANCELLED',{id});
   return {id:updated.id,status:updated.status};});
 }
 async reschedule(userId:string,id:string,scheduledAt:Date,place?:string){
  if(!Number.isFinite(+scheduledAt)||scheduledAt<=new Date()||+scheduledAt>Date.now()+366*86400000)throw new BadRequestException();
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);if(a.ownerId!==userId||['EMERGENCY_TWO_MAN','PLOT_TWIST'].includes(a.mode))throw new ForbiddenException();
   await cancelMissionReminders(tx,id);
   await tx.activityMember.updateMany({where:{activityId:id,userId:{not:userId}},data:{response:'PENDING'}});
   await tx.pollVote.deleteMany({where:{poll:{activityId:id}}});
   await tx.poll.updateMany({where:{activityId:id,closedAt:null},data:{closedAt:new Date()}});
   await tx.activityTask.updateMany({where:{activityId:id},data:{completedAt:null}});
   const updated=await tx.activity.update({where:{id},data:{scheduledAt,place:place??null,status:'PENDING',revision:{increment:1},expiresAt:new Date(scheduledAt.getTime()+86400000)},include:{members:true}});
   for(const member of updated.members)if(member.userId!==userId)await notify(tx,member.userId,'ACTIVITY_RESCHEDULED',{id,revision:updated.revision});
   return this.project(updated,userId);});
 }
 async poll(userId:string,id:string,question:string,options:string[]){
  question=question.trim();options=options.map(o=>o.trim());
  if(!question||question.length>160||options.length<2||options.length>8||options.some(o=>!o||o.length>100)||new Set(options.map(o=>o.toLowerCase())).size!==options.length)throw new BadRequestException('Invalid poll');
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);this.coordination(a);if(a.ownerId!==userId)throw new ForbiddenException();if(await tx.poll.count({where:{activityId:id}})>=50)throw new ConflictException('Poll limit reached');return tx.poll.create({data:{activityId:id,question,options}});});
 }
 async vote(userId:string,id:string,pollId:string,choice:number){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);this.coordination(a);const p=await tx.poll.findFirst({where:{id:pollId,activityId:id}});if(!p||!Number.isInteger(choice)||choice<0||choice>=p.options.length)throw new BadRequestException('Invalid poll vote');if(p.closedAt)throw new ConflictException('Poll closed');return tx.pollVote.upsert({where:{pollId_userId:{pollId,userId}},create:{pollId,userId,choice},update:{choice}});});
 }
 async closePoll(userId:string,id:string,pollId:string){return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);this.coordination(a);if(a.ownerId!==userId)throw new ForbiddenException();const p=await tx.poll.findFirst({where:{id:pollId,activityId:id}});if(!p)throw new NotFoundException();if(!p.closedAt)await tx.poll.update({where:{id:pollId},data:{closedAt:new Date()}});return {closed:true};});}
 async task(userId:string,id:string,assigneeId:string,title:string){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);this.coordination(a);if(a.ownerId!==userId&&assigneeId!==userId)throw new ForbiddenException();if(!title.trim()||title.length>160)throw new BadRequestException('Invalid task');if(await tx.activityTask.count({where:{activityId:id}})>=100)throw new ConflictException('Task limit reached');if(!a.members.some(m=>m.userId===assigneeId&&m.response==='ACCEPTED'))throw new ForbiddenException();return tx.activityTask.create({data:{activityId:id,assigneeId,title}});});
 }
 async done(userId:string,id:string,taskId:string){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);this.coordination(a);const task=await tx.activityTask.findFirst({where:{id:taskId,activityId:id,assigneeId:userId}});if(!task)throw new NotFoundException();if(!task.completedAt)await tx.activityTask.update({where:{id:taskId},data:{completedAt:new Date()}});return {completed:true};});
 }
 async feedback(userId:string,id:string,feedback:string){if(feedback.length>1000)throw new BadRequestException('Feedback too long');return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);if(a.status!=='COMPLETED')throw new ConflictException();await tx.activityMember.update({where:{activityId_userId:{activityId:id,userId}},data:{feedback}});return {saved:true};});}
 async calendar(userId:string,id:string){
  const a=await this.get(this.db,userId,id,true);
  if(!a.scheduledAt||a.status!=='ACTIVE'||a.expiresAt<=new Date())throw new NotFoundException('Scheduled activity unavailable');
  const escape=(v:string)=>v.replace(/\\/g,'\\\\').replace(/\r\n|\r|\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
  const date=(v:Date)=>v.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  const fold=(line:string)=>{const lines:string[]=[];let current='';for(const char of line){if(Buffer.byteLength(current+char)>75){lines.push(current);current=' ';}current+=char;}lines.push(current);return lines.join('\r\n');};
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//TAKE ONE//Mission//EN','BEGIN:VEVENT','UID:'+a.id+'@take-one','DTSTAMP:'+date(a.createdAt),'SEQUENCE:'+String(a.revision),'DTSTART:'+date(a.scheduledAt),'SUMMARY:'+escape(a.title),...(a.place?['LOCATION:'+escape(a.place)]:[]),'END:VEVENT','END:VCALENDAR',''].map(fold).join('\r\n');
 }
 async stats(userId:string){
  const grouped=await this.db.activity.groupBy({by:['mode'],where:{status:'COMPLETED',members:{some:{userId,response:'ACCEPTED'}}},_count:{_all:true}});
  const byMode=Object.fromEntries(MODES.map(mode=>[mode,grouped.find(g=>g.mode===mode)?._count._all??0]));
  const completed=Object.values(byMode).reduce((sum,n)=>sum+n,0);
  const achievements=[...(byMode.MISSION>=1?['FIRST_MISSION']:[]),...(byMode.MISSION>=10?['TEN_MISSIONS']:[]),...(byMode.WINGMAN?['FIRST_WINGMAN']:[]),...(byMode.SETUP?['FIRST_SETUP']:[]),...(byMode.EMERGENCY_TWO_MAN?['FIRST_TWO_MAN']:[]),...(byMode.PLOT_TWIST?['FIRST_PLOT_TWIST']:[]),...(Object.values(byMode).every(n=>n>0)?['ALL_MODES']:[])];
  return {completed,byMode,achievements};
 }
}
