import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import {NestFactory} from '@nestjs/core';
import {ValidationPipe} from '@nestjs/common';
import {AppModule} from '../src/app.module';
import {PrismaService} from '../src/prisma.service';
import {SocialService} from '../src/social/social.service';
import {MatchingService} from '../src/matching/matching.service';
import {SafetyService} from '../src/safety/safety.service';
import {OperationsService} from '../src/operations/operations.service';
import {ChatService} from '../src/communication/chat.service';
import {AuthService} from '../src/auth/auth.service';
import {pairKey} from '../src/common/policy';
import {permitIdentity} from '../src/auth/identity-throttle';
// Real database, password hashing and HTTP tests need a bounded integration timeout on slow CI.
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M4 ranked discovery, private consent, match integrity (PostgreSQL)',()=>{
 let db:PrismaService,social:SocialService,matching:MatchingService,safety:SafetyService,ops:OperationsService,chat:ChatService,auth:AuthService,hash:string;
 let a:string,b:string,c:string,d:string,e:string,first:string,second:string,region:string;
 const password='strong-test-password';
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();
  social=new SocialService(db);matching=new MatchingService(db);safety=new SafetyService(db);ops=new OperationsService(db);chat=new ChatService(db);auth=new AuthService(db);hash=await argon2.hash(password);
 },30000);
 afterAll(async()=>{await db?.$disconnect();});
 const window=()=>[new Date(Date.now()-1000),new Date(Date.now()+3600000)] as const;
 async function users(n:number){
  return Promise.all(Array.from({length:n},()=>{const key=randomUUID().replace(/-/g,'');return db.user.create({data:{email:key+'@example.test',username:'u_'+key,displayName:'M4 Synthetic',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),emailVerifiedAt:new Date(),profile:{create:{interests:['private-not-for-ranking']}}}});}));
 }
 async function ready(x:string,id:string,code=region,lat?:number,lng?:number){await social.selectDuo(x,id);await social.availability(x,id,...window(),code,lat,lng);}
 async function active(x:string,y:string,tags:string[]=[]){
  const f=await social.sendFriendRequest(x,y);await social.respondFriendRequest(y,f.id,true);
  const duo=await social.createDuo(x,y,'Synthetic duo');await social.acceptDuo(y,duo.id);
  if(tags.length)await social.updateDuo(x,duo.id,undefined,undefined,tags);
  await ready(x,duo.id);await ready(y,duo.id);return duo.id;
 }
 beforeEach(async()=>{
  region='M4_'+randomUUID().slice(0,8).toUpperCase();
  [a,b,c,d,e]=(await users(5)).map(u=>u.id);
  first=await active(a,b,[' Coffee  ','MUSIC','coffee','  ']);second=await active(c,d,['coffee',' MUSIC ']);
 });
 async function proposal(){return matching.propose(a,first,second);}
 async function complete(){
  const p=await proposal();for(const u of [a,b,c,d])await matching.vote(u,p.id,'INTERESTED');
  return db.match.findUniqueOrThrow({where:{proposalId:p.id},include:{conversation:true}});
 }
 it('ranks globally across more than 50 candidates, normalizes public tags, excludes personal profile interests, and paginates without duplicates',async()=>{
  const count=62,ids=Array.from({length:count},()=>({duo:randomUUID(),one:randomUUID(),two:randomUUID()}));
  const [from,until]=window();
  await db.$transaction(async tx=>{
   await tx.user.createMany({data:ids.flatMap(({one,two})=>[one,two].map(id=>({id,email:id+'@example.test',username:id,displayName:'Rank fixture',dateOfBirth:new Date('1990-01-01'),passwordHash:hash,emailVerifiedAt:new Date()})))});
   await tx.userProfile.createMany({data:ids.flatMap(({one,two})=>[one,two].map(userId=>({userId,interests:['private-not-for-ranking']})))});
   await tx.friendship.createMany({data:ids.map(({one,two})=>({senderId:one,receiverId:two,status:'ACCEPTED'}))});
   await tx.duo.createMany({data:ids.map(({duo,one,two},i)=>({id:duo,name:'Rank fixture',status:'ACTIVE',pairKey:pairKey(one,two),interests:i%3===0?['coffee','music']:i%3===1?['coffee','other']:['other']}))});
   await tx.duoMember.createMany({data:ids.flatMap(({duo,one,two})=>[one,two].map(userId=>({duoId:duo,userId,acceptedAt:new Date(),availableFrom:from,availableUntil:until,regionCode:region})))});
   for(const {duo,one,two} of ids)await tx.user.updateMany({where:{id:{in:[one,two]}},data:{activeDuoId:duo}});
  },{timeout:20000});
  const all=[];let cursor:string|undefined;
  do{
   const page=await matching.discover(a,first,cursor,10);all.push(...page.items);
   cursor=page.nextCursor??undefined;
  }while(cursor);
  expect(all).toHaveLength(count+1);expect(new Set(all.map(x=>x.id)).size).toBe(count+1);
  expect(all.map(x=>x.score)).toEqual([...all.map(x=>x.score)].sort((x,y)=>y-x));
  expect(all.find(x=>x.id===second)).toMatchObject({score:100,sharedInterests:['coffee','music'],scoreBreakdown:{sharedInterestCount:2,distinctInterestCount:2}});
  expect(all.find(x=>x.id===ids[1].duo)?.score).toBe(33);
  expect(JSON.stringify(all)).not.toMatch(/private-not-for-ranking|cellLat|cellLng|regionCode|radiusKm|availableUntil|passwordHash/);
  expect(all.filter(x=>x.score===100).map(x=>x.id)).toEqual(all.filter(x=>x.score===100).map(x=>x.id).sort());
 },30000);
 it('binds cursor to viewer and duo and denies nonmembers or invalid page sizes',async()=>{
  const [x,y]=(await users(2)).map(u=>u.id);await active(x,y);
  const page=await matching.discover(a,first,undefined,1);expect(page.nextCursor).toBeTruthy();
  await expect(matching.discover(b,first,page.nextCursor!,1)).rejects.toThrow();
  await expect(matching.discover(c,second,page.nextCursor!,1)).rejects.toThrow();
  await expect(matching.discover(e,first)).rejects.toThrow();
  await expect(matching.discover(a,first,undefined,51)).rejects.toThrow();
  await expect(matching.discover(a,first,page.nextCursor!+'x',1)).rejects.toThrow();
 });
 it('hard filters privacy, verified email, independent selection, time, friendship and block in discovery and proposal',async()=>{
  const check=async()=>{expect((await matching.discover(a,first)).items.some(x=>x.id===second)).toBe(false);await expect(proposal()).rejects.toThrow();};
  await social.updateProfile(c,{isIncognito:true});await check();await social.updateProfile(c,{isIncognito:false});await ready(c,second);
  await db.user.update({where:{id:d},data:{emailVerifiedAt:null}});await check();await db.user.update({where:{id:d},data:{emailVerifiedAt:new Date()}});
  await social.selectDuo(d,null);await check();await ready(d,second);
  await social.availability(d,second,new Date(Date.now()+7200000),new Date(Date.now()+10800000),region);await check();await ready(d,second);
  // Simulate a stale friendship row removed out-of-band: discovery still fails closed.
  await db.friendship.deleteMany({where:{OR:[{senderId:c,receiverId:d},{senderId:d,receiverId:c}]}});
  await check();const f=await social.sendFriendRequest(c,d);await social.respondFriendRequest(d,f.id,true);
  await safety.block(d,b);await check();await safety.unblock(d,b);
  expect((await matching.discover(a,first)).items.some(x=>x.id===second)).toBe(true);
  await expect(matching.propose(a,first,first)).rejects.toThrow();
 });
 it('preserves mutual approximate radius across antimeridian and rejects mixed mode and a single restrictive radius',async()=>{
  await ready(a,first,'WEST',0,1799);await ready(b,first,'WEST',0,1799);
  await ready(c,second,'EAST',0,-1800);await ready(d,second,'EAST',0,-1800);
  expect((await matching.discover(a,first)).items.find(x=>x.id===second)?.locationMode).toBe('APPROXIMATE_RADIUS');
  await social.updateProfile(d,{radiusKm:10});expect((await matching.discover(a,first)).items.find(x=>x.id===second)).toBeUndefined();
  await expect(proposal()).rejects.toThrow();await social.updateProfile(d,{radiusKm:25});
  await ready(c,second,'WEST');expect((await matching.discover(a,first)).items.find(x=>x.id===second)).toBeUndefined();
 });
 it('concurrent reverse proposals produce one snapshot and one notification per participant, without auto-voting or leaking deadline from private windows',async()=>{
  const results=await Promise.allSettled([proposal(),matching.propose(c,second,first)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const p=await db.matchProposal.findFirstOrThrow({where:{participants:{some:{userId:a}}},include:{participants:true,votes:true}});
  expect(p.participants.map(x=>x.userId).sort()).toEqual([a,b,c,d].sort());expect(p.votes).toHaveLength(0);
  expect(+p.expiresAt-+p.createdAt).toBe(24*3600000);
  expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:'MATCH_PROPOSAL'}})).toBe(4);
  expect((await matching.discover(a,first)).items.some(x=>x.id===second)).toBe(false);
  await expect(matching.detail(e,p.id)).rejects.toMatchObject({status:404});
  await expect(matching.vote(e,p.id,'INTERESTED')).rejects.toMatchObject({status:404});
  await expect(matching.cancel(e,p.id)).rejects.toMatchObject({status:404});
  expect(await matching.list(e)).toEqual([]);
  expect((await matching.detail(b,p.id)).duos).toHaveLength(2);
 });
 it('four concurrent ballots and lost-response retries finalize exactly one group and notify once, with private votes',async()=>{
  const p=await proposal();await matching.vote(a,p.id,'INTERESTED');await matching.vote(a,p.id,'INTERESTED');
  expect(await db.matchVote.count({where:{proposalId:p.id}})).toBe(1);
  const other=await matching.detail(b,p.id);expect(other.ownVote).toBeNull();expect(other).not.toHaveProperty('votes');expect(other).not.toHaveProperty('participantVotes');
  expect(await db.match.count({where:{proposalId:p.id}})).toBe(0);
  await Promise.all([b,c,d].map(u=>matching.vote(u,p.id,'INTERESTED')));
  const match=await db.match.findUniqueOrThrow({where:{proposalId:p.id},include:{conversation:{include:{members:true}}}});
  expect(match.conversation!.members.map(m=>m.userId).sort()).toEqual([a,b,c,d].sort());
  expect(await matching.vote(d,p.id,'INTERESTED')).toMatchObject({status:'MATCHED',matchId:match.id});
  expect(await db.match.count({where:{proposalId:p.id}})).toBe(1);
  expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:'MATCH_CREATED'}})).toBe(4);
  await expect(matching.vote(d,p.id,'NOT_INTERESTED')).rejects.toThrow();
  expect((await matching.list(a,undefined,100,true))[0].match?.conversationId).toBe(match.conversation!.id);
  await expect(chat.send(e,match.conversation!.id,'no','Unauthorized')).rejects.toThrow();
  expect((await chat.send(a,match.conversation!.id,'yes','Hello')).text).toBe('Hello');
 });
 it('decline and not-now close privately, prevent repeated solicitation during cooldown and permit later re-proposal',async()=>{
  const p=await proposal();await matching.vote(a,p.id,'INTERESTED');
  expect(await matching.vote(b,p.id,'NOT_NOW')).toEqual({id:p.id,status:'DECLINED'});
  expect(await matching.vote(b,p.id,'NOT_NOW')).toEqual({id:p.id,status:'DECLINED'});
  expect(await matching.detail(a,p.id)).toMatchObject({status:'DECLINED',ownVote:'INTERESTED',duos:[]});
  expect((await matching.detail(c,p.id)).ownVote).toBeNull();
  expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:'MATCH_PROPOSAL_CLOSED'}})).toBe(4);
  expect(await db.match.count({where:{proposalId:p.id}})).toBe(0);
  await expect(proposal()).rejects.toThrow();expect((await matching.discover(a,first)).items).toHaveLength(0);
  await db.matchProposal.update({where:{id:p.id},data:{finalizedAt:new Date(Date.now()-25*3600000)}});
  const fresh=await proposal();expect(await matching.vote(d,fresh.id,'NOT_INTERESTED')).toMatchObject({status:'DECLINED'});
 });
 it('expires before vote/cancel without waiting for sweeper, persists closure and permits new proposal',async()=>{
  const p=await proposal();await db.matchProposal.update({where:{id:p.id},data:{expiresAt:new Date(Date.now()-1000)}});
  expect(await matching.detail(a,p.id)).toMatchObject({status:'EXPIRED',duos:[]});
  await expect(matching.vote(a,p.id,'INTERESTED')).rejects.toMatchObject({status:409});
  expect(await db.matchProposal.findUnique({where:{id:p.id}})).toMatchObject({status:'EXPIRED',finalizedAt:expect.any(Date)});
  expect(await db.matchVote.count({where:{proposalId:p.id}})).toBe(0);
  const fresh=await proposal();await db.matchProposal.update({where:{id:fresh.id},data:{expiresAt:new Date(Date.now()-1000)}});
  await expect(matching.cancel(a,fresh.id)).rejects.toMatchObject({status:409});
  const third=await proposal();await db.matchProposal.update({where:{id:third.id},data:{expiresAt:new Date(Date.now()-1000)}});
  await ops.tick();expect(await db.matchProposal.findUnique({where:{id:third.id}})).toMatchObject({status:'EXPIRED',finalizedAt:expect.any(Date)});
 });
 it('revalidates at ballot time even for an out-of-band revoked verification and persists invalidation',async()=>{
  const p=await proposal();await matching.vote(a,p.id,'INTERESTED');
  await db.user.update({where:{id:d},data:{emailVerifiedAt:null}});
  await expect(matching.vote(b,p.id,'INTERESTED')).rejects.toMatchObject({status:409});
  expect(await db.matchProposal.findUnique({where:{id:p.id}})).toMatchObject({status:'INVALIDATED',finalizedAt:expect.any(Date)});
 });
 it('serializes final ballot versus cancellation, with no active match and no duplicate closure',async()=>{
  const p=await proposal();for(const u of [a,b,c])await matching.vote(u,p.id,'INTERESTED');
  await Promise.allSettled([matching.vote(d,p.id,'INTERESTED'),matching.cancel(b,p.id)]);
  const row=await db.matchProposal.findUniqueOrThrow({where:{id:p.id},include:{match:true}});
  expect(['CANCELLED','MATCHED']).toContain(row.status);
  if(row.match)expect(row.match.endedAt).not.toBeNull();
  expect(await db.match.count({where:{proposalId:p.id,endedAt:null}})).toBe(0);
  await matching.cancel(b,p.id);
  expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:{in:['MATCH_PROPOSAL_CLOSED','MATCH_ENDED']}}})).toBe(4);
 });
 it('serializes final ballot versus blocking; once safety commits no live matched chat remains',async()=>{
  const p=await proposal();for(const u of [a,b,c])await matching.vote(u,p.id,'INTERESTED');
  await Promise.allSettled([matching.vote(d,p.id,'INTERESTED'),safety.block(a,d)]);
  const row=await db.matchProposal.findUniqueOrThrow({where:{id:p.id},include:{match:{include:{conversation:true}}}});
  expect(['INVALIDATED','MATCHED']).toContain(row.status);
  if(row.match){expect(row.match.endedAt).not.toBeNull();await expect(chat.send(b,row.match.conversation!.id,'blocked','hello')).rejects.toThrow();}
  expect((await matching.detail(b,p.id)).duos).toEqual([]);
  expect((await matching.discover(a,first)).items).toHaveLength(0);
 });
 it('unmatching is member-only, revokes chat, hides conversation IDs, and imposes pair cooldown',async()=>{
  const match=await complete();await expect(matching.endMatch(e,match.id)).rejects.toMatchObject({status:404});
  expect(await matching.endMatch(c,match.id)).toEqual({ended:true});expect(await matching.endMatch(c,match.id)).toEqual({ended:true});
  expect(await matching.detail(a,match.proposalId)).toMatchObject({match:{id:match.id,endedAt:expect.any(Date),conversationId:null},duos:[]});
  await expect(chat.send(a,match.conversation!.id,'ended','hello')).rejects.toThrow();
  await expect(proposal()).rejects.toThrow();expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:'MATCH_ENDED'}})).toBe(4);
 });
 it('DB rejects an outsider ballot, premature finalization, wrong match pair and conversation membership tampering',async()=>{
  const p=await proposal();
  await expect(db.matchVote.create({data:{proposalId:p.id,userId:e,choice:'INTERESTED'}})).rejects.toThrow();
  await expect(db.matchParticipant.delete({where:{proposalId_userId:{proposalId:p.id,userId:a}}})).rejects.toThrow();
  await expect(db.matchProposal.update({where:{id:p.id},data:{status:'MATCHED',finalizedAt:new Date()}})).rejects.toThrow();
  await expect(db.match.create({data:{proposalId:p.id,pairKey:'wrong',conversation:{create:{kind:'MATCH',members:{create:[a,b,c,d].map(userId=>({userId}))}}}}})).rejects.toThrow();
  for(const u of [a,b,c,d])await matching.vote(u,p.id,'INTERESTED');
  const match=await db.match.findUniqueOrThrow({where:{proposalId:p.id},include:{conversation:true}});
  await expect(db.conversationMember.create({data:{conversationId:match.conversation!.id,userId:e}})).rejects.toThrow();
  await expect(db.matchVote.update({where:{proposalId_userId:{proposalId:p.id,userId:a}},data:{choice:'NOT_NOW'}})).rejects.toThrow();
  await expect(db.matchProposal.update({where:{id:p.id},data:{status:'VOTING',finalizedAt:null}})).rejects.toThrow();
 });
 it('account deletion keeps an opaque proposal snapshot but removes its own ballot and closes the match',async()=>{
  const match=await complete();await safety.remove(a,password);
  expect(await db.matchParticipant.count({where:{proposalId:match.proposalId}})).toBe(4);
  expect(await db.matchVote.count({where:{proposalId:match.proposalId,userId:a}})).toBe(0);
  expect((await db.match.findUniqueOrThrow({where:{id:match.id}})).endedAt).not.toBeNull();
  expect(await matching.detail(b,match.proposalId)).toMatchObject({duos:[],match:{conversationId:null}});
 });
 it('supports scoped proposal history pagination and rejects outsider cursors',async()=>{
  const p=await proposal();await matching.cancel(a,p.id);
  await db.matchProposal.update({where:{id:p.id},data:{finalizedAt:new Date(Date.now()-25*3600000)}});
  const fresh=await proposal();
  expect((await matching.list(b,undefined,1)).map(x=>x.id)).toEqual([fresh.id]);
  expect((await matching.list(b,fresh.id,1)).map(x=>x.id)).toEqual([p.id]);
  await expect(matching.list(e,p.id)).rejects.toThrow();
 });
 it('shares durable proposal abuse limits across service instances while leaving cancellation unrestricted',async()=>{
  const p=await proposal();
  for(let i=0;i<19;i++)expect(await permitIdentity(db,'match-propose',a,20,3600000)).toBe(true);
  await expect(new MatchingService(db).propose(a,first,second)).rejects.toMatchObject({status:429});
  expect(await matching.cancel(a,p.id)).toEqual({cancelled:true});
  expect(await db.notification.count({where:{userId:{in:[a,b,c,d]},kind:'MATCH_PROPOSAL'}})).toBe(4);
 });
 it('authenticates HTTP discovery/proposal/match routes and validates cursors, votes and limits',async()=>{
  const app=await NestFactory.create(AppModule,{logger:false});app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));await app.listen(0,'127.0.0.1');
  const url=await app.getUrl()+'/api/v1',actor=await db.user.findUniqueOrThrow({where:{id:a}}),login=await auth.login(actor.email,password);
  const headers={Authorization:'Bearer '+login.accessToken,'Content-Type':'application/json'};
  const call=(path:string,method='GET',body?:unknown)=>fetch(url+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{
   expect((await fetch(url+'/proposals')).status).toBe(401);
   for(const query of ['?limit=0','?limit=1.2','?limit=51','?after=bad'])expect((await call('/duos/'+first+'/discovery'+query)).status).toBe(400);
   const r=await call('/duos/'+first+'/discovery?limit=1');expect(r.status).toBe(200);expect((await r.json()).items[0].id).toBe(second);
   expect((await call('/proposals','POST',{duoId:first,targetId:second,userId:b})).status).toBe(400);
   const response=await call('/proposals','POST',{duoId:first,targetId:second});expect(response.status).toBe(201);const p=await response.json();
   expect((await call('/proposals/'+p.id+'/vote','POST',{choice:'INVALID'})).status).toBe(400);
   expect((await call('/proposals/'+p.id)).status).toBe(200);
   expect((await call('/matches')).status).toBe(200);
   expect((await call('/matches/'+randomUUID()+'/end','POST')).status).toBe(404);
  }finally{await app.close();}
 },30000);
});
