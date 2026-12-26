import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, friends, notify } from '../common/policy';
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
 private editable(a:{status:string;expiresAt:Date}){if(!['PENDING','ACTIVE'].includes(a.status)||a.expiresAt<=new Date())throw new ConflictException('Activity closed');}
 async create(ownerId:string,mode:Mode,title:string,invitees:string[],scheduledAt?:Date,place?:string){
  const ids=[...new Set([ownerId,...invitees])];
  if(ids.length<2||ids.length>8||invitees.includes(ownerId)||!title.trim()||scheduledAt&&scheduledAt<=new Date())throw new BadRequestException('Invalid activity');
  return atomic(this.db,async tx=>{
   await allowed(tx,ids);
   // Invitations are restricted to friends or people already in the same active match.
   for(const id of invitees)if(!await friends(tx,ownerId,id)&&!await tx.conversation.count({where:{kind:'MATCH',match:{is:{endedAt:null}},AND:[{members:{some:{userId:ownerId}}},{members:{some:{userId:id}}}]}}))throw new ForbiddenException('Participant unavailable');
   if(mode==='EMERGENCY_TWO_MAN'&&ids.length!==4)throw new BadRequestException('Emergency 2-man requires four participants');
   if(mode==='SETUP'&&ids.length<3)throw new BadRequestException('Setup requires at least three participants');
   if(mode==='PLOT_TWIST'){const suggestions=['Coffee and conversation','Board game cafe','Museum visit','Group walk in a public park'];title=suggestions[Math.floor(Math.random()*suggestions.length)];}
   const expiresAt=new Date(mode==='EMERGENCY_TWO_MAN'?Date.now()+3600000:Math.max(Date.now()+7*86400000,(scheduledAt?.getTime()??0)+86400000));
   const activity=await tx.activity.create({data:{ownerId,mode,title,scheduledAt,place,expiresAt,members:{create:ids.map(userId=>({userId,response:userId===ownerId?'ACCEPTED':'PENDING'}))}},include:{members:true}});
   for(const id of invitees)await notify(tx,id,'ACTIVITY_INVITE',{id:activity.id,mode});
   return activity;
  });
 }
 async list(userId:string){const list=await this.db.activity.findMany({where:{members:{some:{userId}}},include:{members:true},orderBy:{createdAt:'desc'},take:100});return list.map(a=>({id:a.id,mode:a.mode,title:a.title,status:a.status,expiresAt:a.expiresAt,ownResponse:a.members.find(m=>m.userId===userId)?.response}));}
 async detail(userId:string,id:string){const a=await this.get(this.db,userId,id);const accepted=a.members.some(m=>m.userId===userId&&m.response==='ACCEPTED');return {id:a.id,title:a.title,mode:a.mode,status:a.status,scheduledAt:a.scheduledAt,place:accepted?a.place:null,members:a.members.map(m=>({userId:m.userId,response:m.userId===userId?m.response:undefined})),polls:accepted?await this.db.poll.findMany({where:{activityId:id},include:{votes:true}}):[],tasks:accepted?await this.db.activityTask.findMany({where:{activityId:id}}):[]};}
 async respond(userId:string,id:string,accept:boolean){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id);this.editable(a);const m=a.members.find(m=>m.userId===userId)!;
   if(m.response!=='PENDING')throw new ConflictException('Invitation already answered');
   await tx.activityMember.update({where:{activityId_userId:{activityId:id,userId}},data:{response:accept?'ACCEPTED':'DECLINED'}});
   if(!accept)return tx.activity.update({where:{id},data:{status:'CANCELLED'}});
   if(await tx.activityMember.count({where:{activityId:id,response:{not:'ACCEPTED'}}})===0)return tx.activity.update({where:{id},data:{status:'ACTIVE'}});
   return {id,status:'PENDING'};});
 }
 async transition(userId:string,id:string,status:'CANCELLED'|'COMPLETED'){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);
   if(status==='COMPLETED'&&(a.ownerId!==userId||a.status!=='ACTIVE'))throw new ForbiddenException();
   const updated=await tx.activity.update({where:{id},data:{status}});
   if(status==='COMPLETED')for(const member of a.members)await notify(tx,member.userId,'ACTIVITY_COMPLETED',{id});
   return updated;});
 }
 async reschedule(userId:string,id:string,scheduledAt:Date,place?:string){
  if(scheduledAt<=new Date())throw new BadRequestException();
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);if(a.ownerId!==userId||a.mode==='EMERGENCY_TWO_MAN')throw new ForbiddenException();
   await tx.activityMember.updateMany({where:{activityId:id,userId:{not:userId}},data:{response:'PENDING'}});
   return tx.activity.update({where:{id},data:{scheduledAt,place,status:'PENDING',expiresAt:new Date(scheduledAt.getTime()+86400000)}});});
 }
 async poll(userId:string,id:string,question:string,options:string[]){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);return tx.poll.create({data:{activityId:id,question,options}});});
 }
 async vote(userId:string,id:string,pollId:string,choice:number){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);const p=await tx.poll.findFirst({where:{id:pollId,activityId:id}});if(!p||choice<0||choice>=p.options.length)throw new BadRequestException('Invalid poll vote');return tx.pollVote.upsert({where:{pollId_userId:{pollId,userId}},create:{pollId,userId,choice},update:{choice}});});
 }
 async task(userId:string,id:string,assigneeId:string,title:string){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);if(!a.members.some(m=>m.userId===assigneeId&&m.response==='ACCEPTED'))throw new ForbiddenException();return tx.activityTask.create({data:{activityId:id,assigneeId,title}});});
 }
 async done(userId:string,id:string,taskId:string){
  return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);this.editable(a);const result=await tx.activityTask.updateMany({where:{id:taskId,activityId:id,assigneeId:userId},data:{completedAt:new Date()}});if(!result.count)throw new NotFoundException();return {completed:true};});
 }
 async feedback(userId:string,id:string,feedback:string){return atomic(this.db,async tx=>{const a=await this.get(tx,userId,id,true);if(a.status!=='COMPLETED')throw new ConflictException();await tx.activityMember.update({where:{activityId_userId:{activityId:id,userId}},data:{feedback}});return {saved:true};});}
 async calendar(userId:string,id:string){
  const a=await this.get(this.db,userId,id,true);
  if(!a.scheduledAt||a.status!=='ACTIVE')throw new NotFoundException('Scheduled activity unavailable');
  const escape=(v:string)=>v.replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
  const date=(v:Date)=>v.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//TAKE ONE//Mission//EN','BEGIN:VEVENT','UID:'+a.id+'@take-one','DTSTAMP:'+date(a.createdAt),'DTSTART:'+date(a.scheduledAt),'SUMMARY:'+escape(a.title),...(a.place?['LOCATION:'+escape(a.place)]:[]),'END:VEVENT','END:VCALENDAR',''].join('\r\n');
 }
 async stats(userId:string){const completed=await this.db.activityMember.count({where:{userId,response:'ACCEPTED',activity:{status:'COMPLETED'}}});return {completed,achievements:completed>=10?['FIRST_MISSION','TEN_MISSIONS']:completed?['FIRST_MISSION']:[]};}
}
