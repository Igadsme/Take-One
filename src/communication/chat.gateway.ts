import { OnModuleDestroy } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayInit, SubscribeMessage, ConnectedSocket, MessageBody, WsException } from '@nestjs/websockets';
import { Server,Socket } from 'socket.io';
import { z } from 'zod';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma.service';
import { ChatEvent, ChatService } from './chat.service';
import {permitIdentity} from '../auth/identity-throttle';
const subscribe=z.object({conversationId:z.string().uuid()}).strict();
const payload=subscribe.extend({clientId:z.string().min(1).max(100),text:z.string().max(4000),mediaId:z.string().uuid().optional()});
const receipt=subscribe.extend({messageId:z.string().uuid()});
@WebSocketGateway({namespace:'/chat',maxHttpBufferSize:16384,cors:{origin:false}})
export class ChatGateway implements OnGatewayConnection,OnGatewayInit,OnModuleDestroy {
 @WebSocketServer()server!:Server;
 constructor(private readonly auth:AuthService,private readonly chat:ChatService,private readonly db:PrismaService){}
 private readonly broadcast=(event:ChatEvent)=>{void this.deliver(event).catch(()=>undefined);};
 afterInit(){this.chat.events.on('chat',this.broadcast);}
 onModuleDestroy(){this.chat.events.off('chat',this.broadcast);}
 private async identity(socket:Socket){
  const token=socket.handshake.auth?.token;
  if(typeof token!=='string')throw new WsException('Unauthorized');
  try{return (await this.auth.verifyAccess(token)).userId;}catch{socket.disconnect(true);throw new WsException('Unauthorized');}
 }
 async handleConnection(socket:Socket){try{await this.identity(socket);}catch{socket.disconnect(true);}}
 private async budget(socket:Socket){
  const user=await this.identity(socket);
  if(!await permitIdentity(this.db,'chat:socket',user,180,60000))throw new WsException('Rate limited');
  return user;
 }
 @SubscribeMessage('subscribe')async subscribe(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  const user=await this.budget(s),d=subscribe.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  try{await this.chat.access(this.db,user,d.data.conversationId);await s.join(d.data.conversationId);return {subscribed:true};}catch{throw new WsException('Conversation unavailable');}
 }
 @SubscribeMessage('unsubscribe')async unsubscribe(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  await this.budget(s);const d=subscribe.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  await s.leave(d.data.conversationId);return {subscribed:false};
 }
 @SubscribeMessage('send')async send(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  const user=await this.budget(s),d=payload.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  try{return await this.chat.send(user,d.data.conversationId,d.data.clientId,d.data.text,d.data.mediaId);}catch{throw new WsException('Cannot send message');}
 }
 @SubscribeMessage('typing')async typing(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  const user=await this.budget(s),d=subscribe.extend({typing:z.boolean()}).safeParse(data);if(!d.success)throw new WsException('Invalid request');
  try{return await this.chat.typing(user,d.data.conversationId,d.data.typing);}catch{throw new WsException('Conversation unavailable');}
 }
 @SubscribeMessage('delivered')async delivered(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){return this.mark(s,data,'delivered');}
 @SubscribeMessage('read')async read(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){return this.mark(s,data,'read');}
 private async mark(s:Socket,data:unknown,kind:'read'|'delivered'){
  const user=await this.budget(s),d=receipt.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  try{return await this.chat.receipt(user,d.data.conversationId,kind,d.data.messageId);}catch{throw new WsException('Conversation unavailable');}
 }
 private async deliver(event:ChatEvent){
  const sockets=await this.server.in(event.conversationId).fetchSockets();
  // Redis adapter supports remote socket rooms. Never broadcast without a fresh authorization check.
  for(const socket of sockets){
   const token=socket.handshake.auth?.token;
   try{
    if(typeof token!=='string')throw new Error();
    const who=await this.auth.verifyAccess(token);
    await this.chat.access(this.db,who.userId,event.conversationId);
    if(who.userId===event.excludeUser)continue;
    if(event.kind==='message'){
     const id=(event.payload as {id:string}).id;
     const message=await this.db.message.findFirst({where:{id,conversationId:event.conversationId,deletedAt:null}});
     if(message)socket.emit('message',message);
    }else socket.emit(event.kind,event.payload);
   }catch{await socket.leave(event.conversationId);}
  }
 }
}
