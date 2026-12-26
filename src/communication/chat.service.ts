import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, friends, pairKey } from '../common/policy';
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
 async open(userId:string,target:string){
  if(userId===target)throw new BadRequestException('Invalid participant');
  return atomic(this.db,async tx=>{
   await allowed(tx,[userId,target]);if(!await friends(tx,userId,target))throw new NotFoundException('Conversation unavailable');
   return tx.conversation.upsert({where:{directKey:pairKey(userId,target)},create:{kind:'DIRECT',directKey:pairKey(userId,target),members:{create:[{userId},{userId:target}]}},update:{},select:{id:true,kind:true}});
  });
 }
 async list(userId:string){
  const rows=await this.db.conversationMember.findMany({where:{userId,archivedAt:null},include:{conversation:{include:{members:true}}},take:100});
  const result=[];
  for(const row of rows){try{await this.access(this.db,userId,row.conversationId);}catch{continue;}
   const unread=await this.db.message.count({where:{conversationId:row.conversationId,senderId:{not:userId},deletedAt:null,...(row.readAt?{createdAt:{gt:row.readAt}}:{})}});
   result.push({id:row.conversationId,kind:row.conversation.kind,memberIds:row.conversation.members.map(m=>m.userId),unread});}
  return result;
 }
 async history(userId:string,id:string,before?:string){
  await this.access(this.db,userId,id);
  const cursor=before?await this.db.message.findFirst({where:{id:before,conversationId:id},select:{id:true,createdAt:true}}):null;
  if(before&&!cursor)throw new BadRequestException('Invalid cursor');
  const rows=await this.db.message.findMany({where:{conversationId:id,deletedAt:null,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:50});
  return {items:rows,nextCursor:rows.length===50?rows[49].id:null};
 }
 async send(userId:string,id:string,clientId:string,text:string,mediaId?:string){
  if((!text.trim()&&!mediaId)||text.length>4000||!clientId||clientId.length>100)throw new BadRequestException('Invalid message');
  const message=await atomic(this.db,async tx=>{
   await this.access(tx,userId,id);
   const existing=await tx.message.findUnique({where:{conversationId_senderId_clientId:{conversationId:id,senderId:userId,clientId}}});
   if(existing){if(existing.text!==text||existing.mediaId!==(mediaId??null)||existing.deletedAt)throw new ConflictException('Message key already used');return existing;}
   if(mediaId&&!await tx.media.findFirst({where:{id:mediaId,ownerId:userId,purpose:'CHAT',message:null}}))throw new NotFoundException('Media unavailable');
   return tx.message.create({data:{conversationId:id,senderId:userId,clientId,text,mediaId}});
  });
  this.events.emit('message',message);return message;
 }
 async read(userId:string,id:string){return atomic(this.db,async tx=>{await this.access(tx,userId,id);return tx.conversationMember.update({where:{conversationId_userId:{conversationId:id,userId}},data:{readAt:new Date()}});});}
 async archive(userId:string,id:string){return atomic(this.db,async tx=>{await this.access(tx,userId,id);await tx.conversationMember.update({where:{conversationId_userId:{conversationId:id,userId}},data:{archivedAt:new Date()}});return {archived:true};});}
 async remove(userId:string,id:string,messageId:string){return atomic(this.db,async tx=>{await this.access(tx,userId,id);const changed=await tx.message.updateMany({where:{id:messageId,conversationId:id,senderId:userId,deletedAt:null},data:{text:'',deletedAt:new Date()}});if(!changed.count)throw new NotFoundException('Message unavailable');return {deleted:true};});}
}
