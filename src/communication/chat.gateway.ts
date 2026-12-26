import { OnModuleDestroy } from '@nestjs/common';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayInit, SubscribeMessage, ConnectedSocket, MessageBody, WsException } from '@nestjs/websockets';
import { Server,Socket } from 'socket.io';
import { Message } from '@prisma/client';
import { z } from 'zod';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma.service';
import { ChatService } from './chat.service';
const subscribe=z.object({conversationId:z.string().uuid()}).strict();
const payload=subscribe.extend({clientId:z.string().min(1).max(100),text:z.string().max(4000),mediaId:z.string().uuid().optional()});
@WebSocketGateway({namespace:'/chat',maxHttpBufferSize:16384,cors:{origin:false}})
export class ChatGateway implements OnGatewayConnection,OnGatewayInit,OnModuleDestroy {
 @WebSocketServer()server!:Server;
 constructor(private readonly auth:AuthService,private readonly chat:ChatService,private readonly db:PrismaService){}
 private readonly broadcast=(msg:Message)=>{void this.deliver(msg).catch(()=>undefined);};
 afterInit(){this.chat.events.on('message',this.broadcast);}
 onModuleDestroy(){this.chat.events.off('message',this.broadcast);}
 private async identity(socket:Socket){
  const token=socket.handshake.auth?.token;
  if(typeof token!=='string')throw new WsException('Unauthorized');
  try{return (await this.auth.verifyAccess(token)).userId;}catch{socket.disconnect(true);throw new WsException('Unauthorized');}
 }
 async handleConnection(socket:Socket){try{await this.identity(socket);}catch{socket.disconnect(true);}}
 private budget(socket:Socket){
  const now=Date.now();const bucket=socket.data.bucket as {start:number;count:number}|undefined;
  if(!bucket||now-bucket.start>10000)socket.data.bucket={start:now,count:1};
  else if(++bucket.count>30)throw new WsException('Rate limited');
 }
 @SubscribeMessage('subscribe')async subscribe(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  this.budget(s);const d=subscribe.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  const user=await this.identity(s);try{await this.chat.access(this.db,user,d.data.conversationId);await s.join(d.data.conversationId);return {subscribed:true};}catch{throw new WsException('Conversation unavailable');}
 }
 @SubscribeMessage('send')async send(@ConnectedSocket()s:Socket,@MessageBody()data:unknown){
  this.budget(s);const d=payload.safeParse(data);if(!d.success)throw new WsException('Invalid request');
  const user=await this.identity(s);try{return await this.chat.send(user,d.data.conversationId,d.data.clientId,d.data.text,d.data.mediaId);}catch{throw new WsException('Cannot send message');}
 }
 private async deliver(msg:Message){
  const sockets=await this.server.in(msg.conversationId).fetchSockets();
  // Recheck every recipient at emission time; a revoked session or block must not keep receiving events.
  for(const socket of sockets){
   const token=socket.handshake.auth?.token;
   try{if(typeof token!=='string')throw new Error();const who=await this.auth.verifyAccess(token);await this.chat.access(this.db,who.userId,msg.conversationId);socket.emit('message',msg);}
   catch{await socket.leave(msg.conversationId);}
  }
 }
}
