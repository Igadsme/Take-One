import { randomUUID,createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { io } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { AccountService } from '../src/auth/account.service';
import { PrismaService } from '../src/prisma.service';
import { AuthService } from '../src/auth/auth.service';
import { SocialService } from '../src/social/social.service';
import { MatchingService } from '../src/matching/matching.service';
import { SafetyService } from '../src/safety/safety.service';
import { ChatService } from '../src/communication/chat.service';
import { ActivityService } from '../src/activities/activity.service';
// Real database, password hashing and HTTP tests need a bounded integration timeout on slow CI.
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('Phase 1 PostgreSQL integration',()=>{
 let db:PrismaService;
 let social:SocialService,auth:AuthService,matching:MatchingService,safety:SafetyService,chat:ChatService,activities:ActivityService;
 const people:string[]=[];
 const stamp=randomUUID().slice(0,8);
 let firstDuo:string,secondDuo:string,proposalId:string,conversationId:string;
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;
  process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});
  await db.$connect();
  auth=new AuthService(db);social=new SocialService(db);matching=new MatchingService(db);safety=new SafetyService(db);chat=new ChatService(db);activities=new ActivityService(db);
  for(let i=0;i<5;i++){
   const user=await auth.register({email:`test-${stamp}-${i}@example.test`,username:`test_${stamp}_${i}`,displayName:`Test ${i}`,password:'strong-test-password',dateOfBirth:'1990-01-01'});
   people.push(user.id);await db.user.update({where:{id:user.id},data:{emailVerifiedAt:new Date()}});
  }
 },30000);
 afterAll(async()=>{await db?.$disconnect();});
 it('login, refresh rotation, session ownership and logout',async()=>{
  const session=await auth.login(`test-${stamp}-0@example.test`,'strong-test-password');
  expect((await auth.verifyAccess(session.accessToken)).userId).toBe(people[0]);
  await expect(auth.logout(people[1],session.sessionId)).rejects.toThrow();
  const rotated=await auth.refresh(session.refreshToken,session.sessionId);
  expect(rotated.refreshToken).not.toBe(session.refreshToken);
  await auth.logout(people[0],session.sessionId);
  await expect(auth.verifyAccess(rotated.accessToken)).rejects.toThrow();
 });
 it('profile update splits displayName and private visibility',async()=>{
  await social.updateProfile(people[0],{displayName:'Updated',visibility:'private'});
  expect((await social.currentUser(people[0])).displayName).toBe('Updated');
  await expect(social.profileByUsername(people[4],`test_${stamp}_0`)).rejects.toThrow();
  await social.updateProfile(people[0],{visibility:'friends_and_discovery'});
  const profile=await social.profileByUsername(people[4],`test_${stamp}_0`);
  expect(profile).not.toHaveProperty('email');expect(profile.profile).not.toHaveProperty('radiusKm');
 });
 it('concurrent reverse friend requests produce one friendship',async()=>{
  const [a,b]=people;
  const results=await Promise.allSettled([social.sendFriendRequest(a,b),social.sendFriendRequest(b,a)]);
  expect(results.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  const row=await db.friendship.findFirstOrThrow({where:{OR:[{senderId:a,receiverId:b},{senderId:b,receiverId:a}]}});
  await social.respondFriendRequest(row.receiverId,row.id,true);
  const second=await social.sendFriendRequest(people[2],people[3]);await social.respondFriendRequest(people[3],second.id,true);
 });
 it('duos require accepted memberships and availability for both members',async()=>{
  const [a,b,c,d]=people;
  const duoA=await social.createDuo(a,b,'First Duo');firstDuo=duoA.id;
  await expect(social.acceptDuo(people[4],firstDuo)).rejects.toThrow();
  await social.acceptDuo(b,firstDuo);
  const duoB=await social.createDuo(c,d,'Second Duo');secondDuo=duoB.id;await social.acceptDuo(d,secondDuo);
  for(const [user,duo] of [[a,firstDuo],[b,firstDuo],[c,secondDuo],[d,secondDuo]]){
   await social.selectDuo(user,duo);await social.availability(user,duo,new Date(Date.now()-1000),new Date(Date.now()+3600000),'ATL');
  }
  const discovered=await matching.discover(a,firstDuo);expect(discovered.items.some(x=>x.id===secondDuo)).toBe(true);
 });
 it('private votes and concurrent unanimous consent create exactly one match',async()=>{
  const p=await matching.propose(people[0],firstDuo,secondDuo);proposalId=p.id;
  await expect(matching.vote(people[4],p.id,'INTERESTED')).rejects.toThrow();
  await matching.vote(people[0],p.id,'INTERESTED');
  const view=(await matching.list(people[1])).find(x=>x.id===p.id);
  expect(view?.ownVote).toBeNull();expect(view).not.toHaveProperty('votes');
  expect(await db.match.count({where:{proposalId:p.id}})).toBe(0);
  await Promise.all([1,2,3].map(i=>matching.vote(people[i],p.id,'INTERESTED')));
  expect(await db.match.count({where:{proposalId:p.id}})).toBe(1);
  const match=await db.match.findUniqueOrThrow({where:{proposalId:p.id},include:{conversation:true}});conversationId=match.conversation!.id;
 });
 it('durable chat is idempotent and enforces membership',async()=>{
  await expect(chat.history(people[4],conversationId)).rejects.toThrow();
  const sent=await chat.send(people[0],conversationId,'message-1','Hello duo!');
  expect((await chat.send(people[0],conversationId,'message-1','Hello duo!')).id).toBe(sent.id);
  expect((await chat.history(people[2],conversationId)).items).toHaveLength(1);
 });
 it('mission acceptance, tasks and polls',async()=>{
  const a=await activities.create(people[0],'MISSION','Coffee',[people[1]]);
  await activities.respond(people[1],a.id,true);
  const poll=await activities.poll(people[0],a.id,'Time?',['Morning','Evening']);
  await activities.vote(people[1],a.id,poll.id,1);
  const t=await activities.task(people[0],a.id,people[1],'Confirm venue');
  await expect(activities.done(people[0],a.id,t.id)).rejects.toThrow();
  await activities.done(people[1],a.id,t.id);
  await activities.transition(people[0],a.id,'COMPLETED');
  expect((await activities.stats(people[1])).completed).toBeGreaterThan(0);
 });
 it('blocking invalidates match and prevents further messages and discovery',async()=>{
  await safety.block(people[0],people[2]);
  expect((await db.match.findUniqueOrThrow({where:{proposalId}})).endedAt).not.toBeNull();
  await expect(chat.send(people[2],conversationId,'message-2','Blocked')).rejects.toThrow();
  await expect(social.profileByUsername(people[2],`test_${stamp}_0`)).rejects.toThrow();
 });
 it('rejects invalid refresh tokens without revocation, revokes confirmed replay',async()=>{
  const session=await auth.login(`test-${stamp}-1@example.test`,'strong-test-password');
  const next=await auth.refresh(session.refreshToken,session.sessionId);
  await expect(auth.refresh('fake-token',session.sessionId)).rejects.toThrow();
  expect((await auth.verifyAccess(next.accessToken)).userId).toBe(people[1]);
  await expect(auth.refresh(session.refreshToken,session.sessionId)).rejects.toThrow();
  await expect(auth.verifyAccess(next.accessToken)).rejects.toThrow();
 });
 it('verification/reset tokens are single-use and reset revokes sessions',async()=>{
  const service=new AccountService(db),token=randomUUID();
  const session=await auth.login(`test-${stamp}-4@example.test`,'strong-test-password');
  await db.accountToken.create({data:{userId:people[4],purpose:'RESET',digest:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+60000)}});
  await service.consume(token,'RESET','another-strong-password');
  await expect(service.consume(token,'RESET','another-strong-password')).rejects.toThrow();
  await expect(auth.verifyAccess(session.accessToken)).rejects.toThrow();
  expect((await auth.login(`test-${stamp}-4@example.test`,'another-strong-password')).accessToken).toBeTruthy();
 });
 it('HTTP validation, authenticated Socket.IO delivery and reconnect history',async()=>{
  const app=await NestFactory.create(AppModule,{logger:false});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.listen(0,'127.0.0.1');
  const url=await app.getUrl();
  const one=await auth.login(`test-${stamp}-0@example.test`,'strong-test-password');
  const two=await auth.login(`test-${stamp}-1@example.test`,'strong-test-password');
  const direct=await chat.open(people[0],people[1]);
  const s1=io(url+'/chat',{auth:{token:one.accessToken},transports:['websocket'],autoConnect:false});
  const s2=io(url+'/chat',{auth:{token:two.accessToken},transports:['websocket'],autoConnect:false});
  try{
   expect((await fetch(url+'/api/v1/users/me')).status).toBe(401);
   expect((await fetch(url+'/api/v1/users/me',{headers:{Authorization:'Bearer '+one.accessToken}})).status).toBe(200);
   const connect=(s:typeof s1)=>new Promise<void>((resolve,reject)=>{s.once('connect',()=>resolve());s.once('connect_error',reject);s.connect();});
   await Promise.all([connect(s1),connect(s2)]);
   expect(await s2.timeout(5000).emitWithAck('subscribe',{conversationId:direct.id})).toEqual({subscribed:true});
   const received=new Promise<unknown>((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('No message event')),5000);s2.once('message',m=>{clearTimeout(timer);resolve(m);});});
   const result=await s1.timeout(5000).emitWithAck('send',{conversationId:direct.id,clientId:'socket-test',text:'Real-time test'});
   expect(result.text).toBe('Real-time test');await expect(received).resolves.toMatchObject({text:'Real-time test'});
   const res=await fetch(url+'/api/v1/conversations/'+direct.id+'/messages',{headers:{Authorization:'Bearer '+two.accessToken}});
   expect(res.status).toBe(200);expect((await res.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({text:'Real-time test'})]));
  }finally{s1.disconnect();s2.disconnect();await app.close();}
 },30000);
 it('database rejects invalid active duo',async()=>{
  await expect(db.duo.create({data:{name:'Invalid',pairKey:randomUUID(),status:'ACTIVE'}})).rejects.toThrow();
 });
});
