import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import {NestFactory} from '@nestjs/core';
import {ValidationPipe} from '@nestjs/common';
import {io,Socket} from 'socket.io-client';
import {AppModule} from '../src/app.module';
import {PrismaService} from '../src/prisma.service';
import {ChatService} from '../src/communication/chat.service';
import {AuthService} from '../src/auth/auth.service';
import {SafetyService} from '../src/safety/safety.service';
import {RedisIoAdapter} from '../src/communication/redis.adapter';
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M5 communication and recovery (PostgreSQL)',()=>{
 let db:PrismaService,chat:ChatService,auth:AuthService,hash:string,a:string,b:string,c:string,admin:string,id:string;
 const password='strong-test-password';
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();hash=await argon2.hash(password);chat=new ChatService(db);auth=new AuthService(db);
 });
 afterAll(async()=>{await db?.$disconnect();});
 beforeEach(async()=>{
  const users=await Promise.all(Array.from({length:4},(_,i)=>{const k=randomUUID();return db.user.create({data:{email:k+'@example.test',username:k,displayName:'M5 fixture',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),role:i===3?'ADMIN':'USER',profile:{create:{interests:[]}}}});}));
  [a,b,c,admin]=users.map(u=>u.id);
  await db.friendship.create({data:{senderId:a,receiverId:b,status:'ACCEPTED'}});id=(await chat.open(a,b)).id;
 });
 it('assigns stable ordered sequences under concurrency and retries without duplicate notifications or events',async()=>{
  const seen:unknown[]=[];const record=(e:unknown)=>seen.push(e);chat.events.on('chat',record);
  try{
   const messages=await Promise.all([chat.send(a,id,'a','first'),chat.send(b,id,'b','second')]);
   expect(messages.map(m=>m.sequence).sort()).toEqual([1,2]);
   expect((await chat.send(a,id,'a','first')).id).toBe(messages[0].id);
   expect(seen).toHaveLength(2);
   expect(await db.notification.count({where:{userId:{in:[a,b]},kind:'CHAT_MESSAGE'}})).toBe(2);
   await expect(chat.send(a,id,'a','changed')).rejects.toThrow();
   await expect(chat.send(c,id,'c','intrude')).rejects.toThrow();
  }finally{chat.events.off('chat',record);}
 });
 it('advances delivered/read monotonically, rejects foreign cursors and counts only unread incoming messages',async()=>{
  const m1=await chat.send(a,id,'1','one'),m2=await chat.send(a,id,'2','two');
  expect((await chat.list(b))[0].unread).toBe(2);
  expect(await chat.receipt(b,id,'delivered',m2.id)).toMatchObject({deliveredSequence:2,readSequence:0});
  expect(await chat.read(b,id,m1.id)).toMatchObject({deliveredSequence:2,readSequence:1});
  expect((await chat.list(b))[0].unread).toBe(1);
  await chat.read(b,id,m2.id);expect(await chat.read(b,id,m1.id)).toMatchObject({readSequence:2,deliveredSequence:2});
  await expect(chat.read(b,id,randomUUID())).rejects.toThrow();await expect(chat.sync(c,id)).rejects.toThrow();
  expect((await chat.sync(a,id)).receipts).toContainEqual({userId:b,readSequence:2,deliveredSequence:2});
 });
 it('restores archived threads and syncs deletions, including earlier-message moderation tombstones',async()=>{
  const m=await chat.send(a,id,'private','private text'),media=await db.media.create({data:{ownerId:a,key:'private/'+randomUUID(),mime:'image/webp',size:5,purpose:'CHAT'}});
  const attachment=await chat.send(a,id,'image','',media.id);await chat.archive(b,id);expect(await chat.list(b)).toEqual([]);
  await chat.send(a,id,'next','next');expect(await chat.list(b)).toHaveLength(1);
  await expect(chat.remove(b,id,m.id)).rejects.toThrow();await chat.remove(a,id,attachment.id);
  expect(await db.media.findUnique({where:{id:media.id}})).toBeNull();
  expect(await db.job.findUnique({where:{dedupeKey:'media-delete:'+media.id}})).toBeTruthy();
  const safety=new SafetyService(db),report=await safety.report(b,a,'Test moderation','MESSAGE',m.id);await safety.resolve(admin,report.id,'REMOVE_CONTENT');
  const sync=await chat.sync(b,id,3);expect(sync.items.map(e=>[e.sequence,e.kind,e.message.text,e.message.mediaId])).toEqual([[4,'message_deleted','',null],[5,'message_deleted','',null]]);
  expect(sync.nextCursor).toBe(5);expect(sync.hasMore).toBe(false);
  await expect(chat.send(a,id,'image','',media.id)).rejects.toThrow();
  expect((await chat.history(b,id)).items.map(x=>x.text)).toEqual(['next']);
 });
 it('paginates ordered offline changes across a deletion and validates cursors',async()=>{
  for(let n=0;n<53;n++)await chat.send(a,id,'msg'+n,'message '+n);
  const first=await chat.sync(b,id);expect(first.items).toHaveLength(50);expect(first.hasMore).toBe(true);
  await chat.remove(a,id,first.items[0].message.id);
  const second=await chat.sync(b,id,first.nextCursor);expect(second.items.map(e=>e.sequence)).toEqual([51,52,53,54]);
  expect(second.items.at(-1)?.kind).toBe('message_deleted');
  await expect(chat.sync(b,id,55)).rejects.toThrow();await expect(chat.history(b,id,'bad')).rejects.toThrow();
 });
 async function socketFlow(redis?:string){
  const apps=await Promise.all(Array.from({length:redis?2:1},()=>NestFactory.create(AppModule,{logger:false})));
  const sockets:Socket[]=[];
  try{
   for(const app of apps){app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));if(redis){const adapter=new RedisIoAdapter(app);await adapter.connect(redis);app.useWebSocketAdapter(adapter);}await app.listen(0,'127.0.0.1');}
   const login=async(userId:string,index:number)=>{const user=await db.user.findUniqueOrThrow({where:{id:userId}}),session=await auth.login(user.email,password);
    const socket=io((await apps[index].getUrl())+'/chat',{auth:{token:session.accessToken},transports:['websocket'],autoConnect:false});sockets.push(socket);
    await new Promise<void>((resolve,reject)=>{socket.once('connect',resolve);socket.once('connect_error',reject);socket.connect();});
    return {socket,session};};
   const x=await login(a,0),y=await login(b,redis?1:0);
   for(const s of [x.socket,y.socket])expect(await s.timeout(5000).emitWithAck('subscribe',{conversationId:id})).toEqual({subscribed:true});
   const once=(s:Socket,event:string)=>new Promise<Record<string,unknown>>((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('Missing '+event)),5000);s.once(event,v=>{clearTimeout(t);resolve(v);});});
   const typing=once(y.socket,'typing');await x.socket.timeout(5000).emitWithAck('typing',{conversationId:id,typing:true});expect(await typing).toMatchObject({userId:a,typing:true});
   const received=once(y.socket,'message');const message=await x.socket.timeout(5000).emitWithAck('send',{conversationId:id,clientId:'socket',text:'hello'});expect(await received).toMatchObject({id:message.id,sequence:1});
   const receipt=once(x.socket,'receipt');await y.socket.timeout(5000).emitWithAck('read',{conversationId:id,messageId:message.id});expect(await receipt).toMatchObject({userId:b,readSequence:1,deliveredSequence:1});
   const deleted=once(y.socket,'message_deleted');await fetch((await apps[0].getUrl())+'/api/v1/conversations/'+id+'/messages/'+message.id,{method:'DELETE',headers:{Authorization:'Bearer '+x.session.accessToken}});expect(await deleted).toMatchObject({id:message.id,text:'',deletedSequence:2});
   await auth.logout(b,y.session.sessionId);
   const leaked=jest.fn();y.socket.on('message',leaked);
   await x.socket.timeout(5000).emitWithAck('send',{conversationId:id,clientId:'after-revoke',text:'private'});await new Promise(resolve=>setTimeout(resolve,500));expect(leaked).not.toHaveBeenCalled();
  }finally{for(const s of sockets)s.disconnect();await Promise.all(apps.map(app=>app.close()));}
 }
 it('authenticates socket events, fans out typing/receipt/delete and denies revoked sessions',()=>socketFlow());
 (process.env.TEST_REDIS_URL?it:it.skip)('delivers across two Nest processes through Redis adapter',()=>socketFlow(process.env.TEST_REDIS_URL));
});
