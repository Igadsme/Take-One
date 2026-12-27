import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { Message } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, friends, notify, pairKey } from '../common/policy';
import { permitIdentity } from '../auth/identity-throttle';
import { deleteMedia } from '../media/media-cleanup';

export type ChatEvent={conversationId:string;kind:'message'|'message_deleted'|'receipt'|'typing';payload:unknown;excludeUser?:string};
const publicMessage=(m:Message)=>({...m,text:m.deletedAt?'':m.text,mediaId:m.deletedAt?null:m.mediaId});
@Injectable()
export class ChatService {
 readonly events=new EventEmitter();
 constructor(private readonly db:PrismaService){}
 async access(db:DB,userId:string,id:string) {
  const c=await db.conversation.findUnique({where:{id},include:{members:true,match:true}});
  if(!c||!c.members.some(m=>m.userId===userId)||c.match?.endedAt)throw new NotFoundException('Conversation unavailable');
  await allowed(db,c.members.map(m=>m.userId));
  if(c.kind==='DIRECT' && (c.members.length!==2 || !await friends(db,c.members[0].userId,c.members[1].userId)))throw new NotFoundException('Conversation unavailable');
  return c;
 }
 private emit(event:ChatEvent){this.events.emit('chat',event);}
 private async budget(userId:string,scope:string,limit:number){
  if(!await permitIdentity(this.db,'chat:'+scope,userId,limit,60000))throw new HttpException('Chat rate limit reached',HttpStatus.TOO_MANY_REQUESTS);
 }
 async open(userId:string,target:string){
  if(userId===target)throw new BadRequestException('Invalid participant');
  return atomic(this.db,async tx=>{
   await allowed(tx,[userId,target]);if(!await friends(tx,userId,target))throw new NotFoundException('Conversation unavailable');
   const c=await tx.conversation.upsert({where:{directKey:pairKey(userId,target)},create:{kind:'DIRECT',directKey:pairKey(userId,target),members:{create:[{userId},{userId:target}]}},update:{},select:{id:true,kind:true}});
   await tx.conversationMember.update({where:{conversationId_userId:{conversationId:c.id,userId}},data:{archivedAt:null}});
   return c;
  });
 }
 async list(userId:string){
  const rows=await this.db.conversationMember.findMany({where:{userId,archivedAt:null},include:{conversation:{include:{members:true}}},orderBy:{conversation:{createdAt:'desc'}},take:100});
  const result=[];
  for(const row of rows){try{await this.access(this.db,userId,row.conversationId);}catch{continue;}
   const unread=await this.db.message.count({where:{conversationId:row.conversationId,senderId:{not:userId},deletedAt:null,sequence:{gt:row.readSequence}}});
   result.push({id:row.conversationId,kind:row.conversation.kind,memberIds:row.conversation.members.map(m=>m.userId),unread,lastSequence:row.conversation.lastSequence});}
  return result;
 }
 async history(userId:string,id:string,before?:string){
  return atomic(this.db,async tx=>{
   await this.access(tx,userId,id);
   if(before!==undefined&&!isUUID(before))throw new BadRequestException('Invalid cursor');
   const cursor=before?await tx.message.findFirst({where:{id:before,conversationId:id},select:{sequence:true}}):null;
   if(before&&!cursor)throw new BadRequestException('Invalid cursor');
   const rows=await tx.message.findMany({where:{conversationId:id,deletedAt:null,...(cursor?{sequence:{lt:cursor.sequence}}:{})},orderBy:{sequence:'desc'},take:51});
   return {items:rows.slice(0,50).map(publicMessage),nextCursor:rows.length>50?rows[49].id:null};
  });
 }
 async sync(userId:string,id:string,after=0){
  if(!Number.isSafeInteger(after)||after<0)throw new BadRequestException('Invalid sync cursor');
  return atomic(this.db,async tx=>{
   const c=await this.access(tx,userId,id);
   if(after>c.lastSequence)throw new BadRequestException('Invalid sync cursor');
   const sent=await tx.message.findMany({where:{conversationId:id,sequence:{gt:after}},orderBy:{sequence:'asc'},take:51});
   const deleted=await tx.message.findMany({where:{conversationId:id,deletedSequence:{gt:after}},orderBy:{deletedSequence:'asc'},take:51});
   const changes=[...sent.map(m=>({sequence:m.sequence,kind:'message',message:publicMessage(m)})),...deleted.map(m=>({sequence:m.deletedSequence!,kind:'message_deleted',message:publicMessage(m)}))].sort((a,b)=>a.sequence-b.sequence);
   const items=changes.slice(0,50);
   return {items,nextCursor:items.at(-1)?.sequence??after,hasMore:changes.length>50,lastSequence:c.lastSequence,receipts:c.members.map(m=>({userId:m.userId,readSequence:m.readSequence,deliveredSequence:m.deliveredSequence}))};
  });
 }
 async send(userId:string,id:string,clientId:string,text:string,mediaId?:string){
  if((!text.trim()&&!mediaId)||text.length>4000||!clientId||clientId.length>100)throw new BadRequestException('Invalid message');
  await this.budget(userId,'send',60);
  const result=await atomic(this.db,async tx=>{
   const c=await this.access(tx,userId,id);
   const existing=await tx.message.findUnique({where:{conversationId_senderId_clientId:{conversationId:id,senderId:userId,clientId}}});
   if(existing){if(existing.text!==text||existing.mediaId!==(mediaId??null)||existing.deletedAt)throw new ConflictException('Message key already used');return {message:existing,created:false};}
   if(mediaId&&!await tx.media.findFirst({where:{id:mediaId,ownerId:userId,purpose:'CHAT',message:null}}))throw new NotFoundException('Media unavailable');
   const seq=await tx.conversation.update({where:{id},data:{lastSequence:{increment:1}},select:{lastSequence:true}});
   const message=await tx.message.create({data:{conversationId:id,senderId:userId,clientId,text,mediaId,sequence:seq.lastSequence}});
   await tx.conversationMember.updateMany({where:{conversationId:id,archivedAt:{not:null}},data:{archivedAt:null}});
   for(const member of c.members)if(member.userId!==userId)await notify(tx,member.userId,'CHAT_MESSAGE',{conversationId:id,messageId:message.id});
   return {message,created:true};
  });
  const message=publicMessage(result.message);
  if(result.created)this.emit({conversationId:id,kind:'message',payload:message});
  return message;
 }
 async receipt(userId:string,id:string,kind:'read'|'delivered',messageId?:string){
  if(messageId!==undefined&&!isUUID(messageId))throw new BadRequestException('Invalid message cursor');
  const {row,changed}=await atomic(this.db,async tx=>{
   const c=await this.access(tx,userId,id), own=c.members.find(m=>m.userId===userId)!;
   const message=messageId?await tx.message.findFirst({where:{id:messageId,conversationId:id},select:{sequence:true}}):null;
   if(messageId&&!message)throw new BadRequestException('Invalid message cursor');
   const seq=message?.sequence??c.lastSequence;
   const readSequence=kind==='read'?Math.max(own.readSequence,seq):own.readSequence;
   const deliveredSequence=Math.max(own.deliveredSequence,seq);
   if(readSequence===own.readSequence&&deliveredSequence===own.deliveredSequence)return {row:own,changed:false};
   const row=await tx.conversationMember.update({where:{conversationId_userId:{conversationId:id,userId}},data:{readSequence,deliveredSequence,...(kind==='read'?{readAt:new Date()}:{})}});
   return {row,changed:true};
  });
  if(changed)this.emit({conversationId:id,kind:'receipt',payload:{conversationId:id,userId,readSequence:row.readSequence,deliveredSequence:row.deliveredSequence}});
  return row;
 }
 read(userId:string,id:string,messageId?:string){return this.receipt(userId,id,'read',messageId);}
 async typing(userId:string,id:string,typing:boolean){
  await this.budget(userId,'typing',60);
  await this.access(this.db,userId,id);
  this.emit({conversationId:id,kind:'typing',excludeUser:userId,payload:{conversationId:id,userId,typing,expiresAt:new Date(Date.now()+5000)}});
  return {ok:true};
 }
 async archive(userId:string,id:string,archived=true){return atomic(this.db,async tx=>{await this.access(tx,userId,id);await tx.conversationMember.update({where:{conversationId_userId:{conversationId:id,userId}},data:{archivedAt:archived?new Date():null}});return {archived};});}
 async remove(userId:string,id:string,messageId:string){
  const message=await atomic(this.db,async tx=>{
   await this.access(tx,userId,id);
   const m=await tx.message.findFirst({where:{id:messageId,conversationId:id,senderId:userId,deletedAt:null}});
   if(!m)throw new NotFoundException('Message unavailable');
   if(m.mediaId)await deleteMedia(tx,m.mediaId);
   return tx.message.update({where:{id:messageId},data:{text:'',deletedAt:new Date(),mediaId:null}});
  });
  this.emit({conversationId:id,kind:'message_deleted',payload:publicMessage(message)});
  return {deleted:true};
 }
}
