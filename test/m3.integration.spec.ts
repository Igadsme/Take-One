import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import {ValidationPipe} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {AppModule} from '../src/app.module';
import {PrismaService} from '../src/prisma.service';
import {SocialService} from '../src/social/social.service';
import {MatchingService} from '../src/matching/matching.service';
import {SafetyService} from '../src/safety/safety.service';
import {OperationsService} from '../src/operations/operations.service';
import {AuthService} from '../src/auth/auth.service';
// Real database, password hashing and HTTP tests need a bounded integration timeout on slow CI.
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M3 duo lifecycle and availability (PostgreSQL)',()=>{
 let db:PrismaService,social:SocialService,matching:MatchingService,safety:SafetyService,ops:OperationsService,auth:AuthService,hash:string;
 let a:string,b:string,c:string,d:string,e:string,friendId:string;
 const password='strong-test-password';
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;
  process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();
  social=new SocialService(db);matching=new MatchingService(db);safety=new SafetyService(db);ops=new OperationsService(db);auth=new AuthService(db);hash=await argon2.hash(password);
 });
 afterAll(async()=>{await db?.$disconnect();});
 async function friend(x:string,y:string){const f=await social.sendFriendRequest(x,y);await social.respondFriendRequest(y,f.id,true);return f.id;}
 beforeEach(async()=>{
  const users=await Promise.all(Array.from({length:5},()=>{const key=randomUUID().replace(/-/g,'');return db.user.create({data:{email:key+'@example.test',username:'u_'+key,displayName:'M3 User',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),emailVerifiedAt:new Date(),profile:{create:{interests:[]}}}});}));
  [a,b,c,d,e]=users.map(u=>u.id);friendId=await friend(a,b);
 });
 const window=()=>[new Date(Date.now()-1000),new Date(Date.now()+3600000)] as const;
 async function active(x=a,y=b){const duo=await social.createDuo(x,y,'Duo');await social.acceptDuo(y,duo.id);return duo.id;}
 async function ready(x:string,id:string,region='ATL',lat?:number,lng?:number){await social.selectDuo(x,id);await social.availability(x,id,...window(),region,lat,lng);}
 it('requires accepted friendship, a distinct invitee and exactly one live unordered pair under concurrent creation',async()=>{
  await expect(social.createDuo(a,a,'Myself')).rejects.toThrow();
  await expect(social.createDuo(a,c,'Stranger')).rejects.toThrow();
  const results=await Promise.allSettled([social.createDuo(a,b,'One'),social.createDuo(b,a,'Two')]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const duo=await db.duo.findFirstOrThrow({where:{members:{some:{userId:a}},status:'PENDING'},include:{members:true}});
  expect(duo.members.filter(m=>m.acceptedAt)).toHaveLength(1);
  expect(await db.notification.count({where:{userId:{in:[a,b]},kind:'DUO_INVITATION'}})).toBe(1);
 });
 it('enforces caller-specific accept, cancel, decline and edit permissions, and notifies the inviter once',async()=>{
  const duo=await social.createDuo(a,b,'Invite');
  await expect(social.acceptDuo(a,duo.id)).rejects.toThrow();
  await expect(social.acceptDuo(c,duo.id)).rejects.toThrow();
  await expect(social.closeDuo(a,duo.id,'DECLINED')).rejects.toThrow();
  await expect(social.closeDuo(b,duo.id,'CANCELLED')).rejects.toThrow();
  await expect(social.detailDuo(c,duo.id)).rejects.toThrow();
  await expect(social.selectDuo(a,duo.id)).rejects.toThrow();
  await expect(social.updateDuo(a,duo.id,'Changed')).rejects.toThrow();
  const results=await Promise.allSettled([social.acceptDuo(b,duo.id),social.acceptDuo(b,duo.id)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(await db.notification.count({where:{userId:a,kind:'DUO_ACCEPTED'}})).toBe(1);
  await expect(social.updateDuo(c,duo.id,'Unauthorized')).rejects.toThrow();
  expect(await social.updateDuo(b,duo.id,undefined,'Description',['coffee'])).toMatchObject({name:'Invite',description:'Description',interests:['coffee']});
  await expect(social.updateDuo(b,duo.id)).rejects.toThrow();
  await expect(social.closeDuo(b,duo.id,'DECLINED')).rejects.toThrow();
 });
 it('records decline/cancel independently, releases the pair, and does not revive old invitations',async()=>{
  const first=await social.createDuo(a,b,'First');
  expect(await social.closeDuo(b,first.id,'DECLINED')).toMatchObject({status:'DISSOLVED',endReason:'DECLINED'});
  const second=await social.createDuo(a,b,'Second');
  expect(await social.closeDuo(a,second.id,'CANCELLED')).toMatchObject({status:'DISSOLVED',endReason:'CANCELLED'});
  await expect(social.acceptDuo(b,first.id)).rejects.toThrow();
  expect((await social.createDuo(b,a,'Third')).status).toBe('PENDING');
  expect(await db.duo.count({where:{members:{some:{userId:a}},status:'PENDING'}})).toBe(1);
 });
 it('projects expired invitations before the sweep, rejects acceptance, and permits a replacement invite',async()=>{
  const first=await social.createDuo(a,b,'Expiring');
  await db.duo.update({where:{id:first.id},data:{inviteExpiresAt:new Date(Date.now()-1000)}});
  expect(await social.detailDuo(b,first.id)).toMatchObject({status:'DISSOLVED',endReason:'EXPIRED'});
  await expect(social.acceptDuo(b,first.id)).rejects.toThrow();
  const fresh=await social.createDuo(b,a,'New');
  expect(fresh.id).not.toBe(first.id);
  expect(await db.duo.findUnique({where:{id:first.id}})).toMatchObject({status:'DISSOLVED',endReason:'EXPIRED'});
  await db.duo.update({where:{id:fresh.id},data:{inviteExpiresAt:new Date(Date.now()-1000)}});
  await ops.tick();await ops.tick();
  expect(await db.duo.findUnique({where:{id:fresh.id}})).toMatchObject({status:'DISSOLVED',endReason:'EXPIRED'});
 });
 it('serializes accept versus decline, preserving exactly one outcome',async()=>{
  const duo=await social.createDuo(a,b,'Race');
  const results=await Promise.allSettled([social.acceptDuo(b,duo.id),social.closeDuo(b,duo.id,'DECLINED')]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const row=await db.duo.findUniqueOrThrow({where:{id:duo.id},include:{members:true}});
  expect(row.members.filter(m=>m.acceptedAt)).toHaveLength(row.status==='ACTIVE'?2:1);
  expect(['ACTIVE','DISSOLVED']).toContain(row.status);
 });
 it('checks selection, verified identity and privacy before availability; returns only self location',async()=>{
  const id=await active();
  await expect(social.availability(a,id,...window(),'ATL')).rejects.toThrow();
  await social.selectDuo(a,id);await db.user.update({where:{id:a},data:{emailVerifiedAt:null}});
  await expect(social.availability(a,id,...window(),'ATL')).rejects.toThrow();
  await db.user.update({where:{id:a},data:{emailVerifiedAt:new Date()}});
  await social.updateProfile(a,{isIncognito:true});await expect(social.availability(a,id,...window(),'ATL')).rejects.toThrow();
  await social.updateProfile(a,{isIncognito:false});
  await ready(a,id,'atl',338,-844);
  expect(await social.detailDuo(a,id)).toMatchObject({availabilityReady:false,selected:true});
  await ready(b,id,'ATL',338,-844);
  const info=await social.detailDuo(a,id);
  expect(info.availabilityReady).toBe(true);
  expect(info.members.find(m=>m.userId===a)).toMatchObject({regionCode:'ATL',cellLat:338,cellLng:-844});
  expect(info.members.find(m=>m.userId===b)).not.toHaveProperty('regionCode');
  expect(info.members.find(m=>m.userId===b)).not.toHaveProperty('cellLat');
  expect(info.members.find(m=>m.userId===b)).not.toHaveProperty('availableFrom');
  expect((await social.listDuos(b)).find(x=>x.id===id)?.members.find(m=>m.userId===a)).not.toHaveProperty('cellLng');
  await social.availability(a,id,null,null);
  expect(await social.detailDuo(b,id)).toMatchObject({availabilityReady:false});
  expect(await db.duoMember.findUnique({where:{duoId_userId:{duoId:id,userId:a}}})).toMatchObject({availableUntil:null,regionCode:null,cellLat:null,cellLng:null});
 });
 it('switching/deselecting clears only the caller consent, never reuses old availability',async()=>{
  await friend(a,c);const first=await active(),second=await active(a,c);
  await ready(a,first,'ATL',338,-844);await ready(b,first,'ATL',338,-844);
  await social.selectDuo(a,second);await social.selectDuo(a,first);
  expect(await db.duoMember.findUnique({where:{duoId_userId:{duoId:first,userId:a}}})).toMatchObject({availableUntil:null,cellLat:null});
  expect((await db.duoMember.findUniqueOrThrow({where:{duoId_userId:{duoId:first,userId:b}}})).cellLat).toBe(338);
  await social.selectDuo(a,null);expect((await social.currentUser(a)).activeDuoId).toBeNull();
 });
 it('only overlapping current windows and mutually acceptable radius qualify for discovery/proposal, without returning location',async()=>{
  await friend(c,d);const first=await active(),second=await active(c,d);
  await ready(a,first,'REGION_A',338,-844);await ready(b,first,'REGION_A',338,-844);
  await ready(c,second,'REGION_B',338,-843);await ready(d,second,'REGION_B',338,-843);
  expect((await matching.discover(a,first)).items).toEqual(expect.arrayContaining([expect.objectContaining({id:second,locationMode:'APPROXIMATE_RADIUS'})]));
  const item=(await matching.discover(a,first)).items.find(x=>x.id===second)!;
  expect(JSON.stringify(item)).not.toMatch(/cellLat|cellLng|regionCode|radiusKm|availableUntil/);
  await social.updateProfile(d,{radiusKm:1});expect((await matching.discover(a,first)).items.find(x=>x.id===second)).toBeUndefined();
  await expect(matching.propose(a,first,second)).rejects.toThrow();
  await social.updateProfile(d,{radiusKm:25});
  await social.availability(c,second,...window(),'REGION_A');expect((await matching.discover(a,first)).items.find(x=>x.id===second)).toBeUndefined();
  await ready(c,second,'REGION_B',338,-843);
  const later=new Date(Date.now()+7200000);await social.availability(c,second,later,new Date(+later+3600000),'REGION_B',338,-843);
  await expect(matching.propose(a,first,second)).rejects.toThrow();
 });
 it('withdrawal invalidates pending ballots and expiry sweep removes location even before new consent',async()=>{
  await friend(c,d);const first=await active(),second=await active(c,d);
  for(const [u,id] of [[a,first],[b,first],[c,second],[d,second]])await ready(u,id,'ATL',338,-844);
  const proposal=await matching.propose(a,first,second);await matching.vote(a,proposal.id,'INTERESTED');
  await social.availability(a,first,null,null);
  expect(await db.matchProposal.findUnique({where:{id:proposal.id}})).toMatchObject({status:'INVALIDATED'});
  await expect(matching.vote(b,proposal.id,'INTERESTED')).rejects.toThrow();
  await ready(a,first,'ATL',338,-844);
  const fresh=await matching.propose(a,first,second);
  await db.duoMember.update({where:{duoId_userId:{duoId:first,userId:a}},data:{availableFrom:new Date(Date.now()-2000),availableUntil:new Date(Date.now()-1000)}});
  expect((await social.detailDuo(a,first)).members.find(m=>m.userId===a)).toMatchObject({regionCode:null,cellLat:null});
  await ops.tick();
  expect(await db.duoMember.findUnique({where:{duoId_userId:{duoId:first,userId:a}}})).toMatchObject({availableUntil:null,regionCode:null,cellLat:null});
  expect(await db.matchProposal.findUnique({where:{id:fresh.id}})).toMatchObject({status:'INVALIDATED'});
 });
 it('dissolution clears both selections and private windows, closes existing matches, and preserves terminal reason',async()=>{
  await friend(c,d);const first=await active(),second=await active(c,d);
  for(const [u,id] of [[a,first],[b,first],[c,second],[d,second]])await ready(u,id,'ATL');
  const p=await matching.propose(a,first,second);
  for(const u of [a,b,c,d])await matching.vote(u,p.id,'INTERESTED');
  expect(await social.dissolveDuo(a,first)).toMatchObject({endReason:'DISSOLVED'});
  expect(await db.user.count({where:{id:{in:[a,b]},activeDuoId:null}})).toBe(2);
  expect(await db.duoMember.count({where:{duoId:first,regionCode:{not:null}}})).toBe(0);
  expect((await db.match.findUniqueOrThrow({where:{proposalId:p.id}})).endedAt).not.toBeNull();
  await safety.block(a,b);expect(await db.duo.findUnique({where:{id:first}})).toMatchObject({endReason:'DISSOLVED'});
 });
 it('concurrent selection and dissolution cannot leave a dangling selection',async()=>{
  const id=await active();await Promise.allSettled([social.selectDuo(a,id),social.dissolveDuo(b,id)]);
  expect(await db.duo.findUnique({where:{id}})).toMatchObject({status:'DISSOLVED'});
  expect((await social.currentUser(a)).activeDuoId).toBeNull();
 });
 it('friend removal and blocking prevent invitations/acceptance, with no automatic restoration',async()=>{
  let duo=await social.createDuo(a,b,'First');
  await social.removeFriend(a,friendId);await expect(social.acceptDuo(b,duo.id)).rejects.toThrow();
  expect(await db.duo.findUnique({where:{id:duo.id}})).toMatchObject({endReason:'UNAVAILABLE'});
  await friend(a,b);duo=await social.createDuo(a,b,'Again');await safety.block(b,a);
  await expect(social.acceptDuo(b,duo.id)).rejects.toThrow();
  await safety.unblock(b,a);await expect(social.createDuo(a,b,'No friendship')).rejects.toThrow();
 });
 it('database rejects invalid selections and partial/invalid location cells, even outside service code',async()=>{
  const id=await active();
  await expect(db.user.update({where:{id:c},data:{activeDuoId:id}})).rejects.toThrow();
  await expect(db.duoMember.update({where:{duoId_userId:{duoId:id,userId:a}},data:{availableFrom:window()[0],availableUntil:window()[1],regionCode:'ATL'}})).rejects.toThrow();
  await social.selectDuo(a,id);
  await expect(db.duoMember.update({where:{duoId_userId:{duoId:id,userId:a}},data:{availableFrom:window()[0],availableUntil:window()[1],regionCode:'ATL',cellLat:1}})).rejects.toThrow();
  await expect(db.duo.update({where:{id},data:{status:'DISSOLVED'}})).rejects.toThrow();
 });
 it('shares an account-level location/radius change limit across service instances without limiting clear',async()=>{
  const id=await active();await social.selectDuo(a,id);
  const other=new SocialService(db), fixed=window();
  await social.availability(a,id,...fixed,'ATL',338,-844);
  for(let i=0;i<19;i++)await other.updateProfile(a,{radiusKm:25+i%2});
  await expect(other.availability(a,id,...fixed,'ATL',338,-843)).rejects.toMatchObject({status:429});
  await expect(social.updateProfile(a,{radiusKm:30})).rejects.toMatchObject({status:429});
  await social.availability(a,id,null,null);
  await social.updateProfile(a,{isIncognito:true,radiusKm:10});
  expect(await db.duoMember.findUnique({where:{duoId_userId:{duoId:id,userId:a}}})).toMatchObject({cellLat:null,regionCode:null});
 });
 it('authenticates HTTP routes, rejects null/raw GPS/malformed timestamps, and supports explicit deselection',async()=>{
  const id=await active(),app=await NestFactory.create(AppModule,{logger:false});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.listen(0,'127.0.0.1');const url=await app.getUrl()+'/api/v1';
  const user=await db.user.findUniqueOrThrow({where:{id:a}}),login=await auth.login(user.email,password);
  const headers={Authorization:'Bearer '+login.accessToken,'Content-Type':'application/json'};
  const call=(path:string,method='GET',body?:unknown)=>fetch(url+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  try{
   expect((await fetch(url+'/duos')).status).toBe(401);
   expect((await call('/duos/not-uuid')).status).toBe(400);
   expect((await call('/duos/'+id+'/select','POST')).status).toBe(201);
   const base={from:window()[0].toISOString(),until:window()[1].toISOString(),regionCode:'ATL'};
   for(const input of [{...base,latitude:33.8},{...base,cellLat:33.8,cellLng:-84.4},{...base,cellLat:null,cellLng:null},{...base,from:'2026-12-25'},{...base,until:null},{regionCode:'ATL'}])expect((await call('/duos/'+id+'/availability','PATCH',input)).status).toBe(400);
   expect((await call('/duos/'+id+'/availability','PATCH',{...base,cellLat:338,cellLng:-844})).status).toBe(200);
   expect((await call('/duos/'+id,'PATCH',{description:'updated only'})).status).toBe(200);
   expect((await call('/duos/'+id,'PATCH',{name:null})).status).toBe(400);
   expect((await call('/duos/selection','DELETE')).status).toBe(200);
   expect(await (await call('/duos/'+id)).json()).toMatchObject({selected:false});
  }finally{await app.close();}
 },30000);
});
