import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import {PrismaService} from '../src/prisma.service';
import {ActivityService} from '../src/activities/activity.service';
import {SocialService} from '../src/social/social.service';
import {SafetyService} from '../src/safety/safety.service';
import {PLOT_TWISTS} from '../src/activities/social-modes';
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M6 social modes and independent consent (PostgreSQL)',()=>{
 let db:PrismaService,service:ActivityService,social:SocialService,hash:string,a:string,b:string,c:string,d:string,e:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();hash=await argon2.hash('strong-test-password');service=new ActivityService(db);social=new SocialService(db);
 });
 afterAll(async()=>{await db?.$disconnect();});
 beforeEach(async()=>{
  const users=await Promise.all(Array.from({length:5},()=>{const k=randomUUID();return db.user.create({data:{email:k+'@example.test',username:k,displayName:'M6 fixture',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),emailVerifiedAt:new Date(),profile:{create:{interests:[]}}}});}));
  [a,b,c,d,e]=users.map(u=>u.id);
  await db.friendship.createMany({data:[{senderId:a,receiverId:b,status:'ACCEPTED'},{senderId:a,receiverId:c,status:'ACCEPTED'},{senderId:c,receiverId:d,status:'ACCEPTED'}]});
 });
 async function duos(){
  const first=await social.createDuo(a,b,'Source');await social.acceptDuo(b,first.id);const second=await social.createDuo(c,d,'Target');await social.acceptDuo(d,second.id);
  const region='M6_'+randomUUID().slice(0,8).toUpperCase();
  for(const [u,id] of [[a,first.id],[b,first.id],[c,second.id],[d,second.id]]){await social.selectDuo(u,id);await social.availability(u,id,new Date(Date.now()-1000),new Date(Date.now()+3600000),region);}
  return [first.id,second.id] as const;
 }
 it('Wingman assigns a friend and optional guest; no participation before all consent',async()=>{
  const w=await service.create(a,'WINGMAN','Introductions',[b,c],undefined,'Public café');
  expect(w.members).toEqual(expect.arrayContaining([expect.objectContaining({userId:b,role:'WINGMAN'}),expect.objectContaining({userId:c,role:'GUEST'})]));
  expect((await service.detail(b,w.id)).place).toBeNull();await expect(service.poll(a,w.id,'When?',['a','b'])).rejects.toThrow();
  expect((await service.respond(b,w.id,true)).status).toBe('PENDING');expect((await service.respond(c,w.id,true)).status).toBe('ACTIVE');
  expect((await service.detail(b,w.id)).place).toBe('Public café');await expect(service.transition(b,w.id,'COMPLETED')).rejects.toThrow();
  expect((await service.transition(b,w.id,'CANCELLED')).status).toBe('CANCELLED');
  await expect(service.create(a,'WINGMAN','bad',[e])).rejects.toThrow();
 });
 it('Setup hides other guest and sensitive details until both individually accept; decline cancels',async()=>{
  const s=await service.create(a,'SETUP','Meet '+c,[b,c],undefined,'Venue');
  expect((await service.detail(b,s.id)).members.map(m=>m.userId)).not.toContain(c);
  expect(JSON.stringify(await service.detail(b,s.id))).not.toContain(c);
  await service.respond(b,s.id,true);expect((await service.detail(b,s.id)).place).toBeNull();
  expect((await service.respond(c,s.id,false)).status).toBe('CANCELLED');await expect(service.respond(c,s.id,true)).rejects.toThrow();
  await expect(service.create(a,'SETUP','bad',[b])).rejects.toThrow();
  const next=await service.create(a,'SETUP','Meet',[b,c],undefined,'Venue');await Promise.all([service.respond(b,next.id,true),service.respond(c,next.id,true)]);
  expect(await service.detail(b,next.id)).toMatchObject({status:'ACTIVE',place:'Venue',members:expect.arrayContaining([expect.objectContaining({userId:c,role:'GUEST'})])});
  await service.reschedule(a,next.id,new Date(Date.now()+3600000),'New venue');expect((await service.detail(b,next.id)).place).toBeNull();
 });
 it('Plot Twist chooses a safe server-authored suggestion and reveals it only after consent',async()=>{
  const p=await service.create(a,'PLOT_TWIST','client controlled surprise',[b,c],undefined,'private place');
  expect(p.title).toBe('Mystery activity');expect((await service.list(b)).find(x=>x.id===p.id)?.title).toBe('Mystery activity');
  await service.respond(b,p.id,true);expect((await service.detail(a,p.id)).title).toBe('Mystery activity');
  await service.respond(c,p.id,true);const detail=await service.detail(b,p.id);expect(PLOT_TWISTS).toContain(detail.title);expect(detail.place).toBeNull();
  await expect(service.reschedule(a,p.id,new Date(Date.now()+3600000))).rejects.toThrow();
 });
 it('Emergency discovery returns only eligible duos and no private location or window; exact four consent',async()=>{
  const [source,target]=await duos();
  expect((await service.emergencyDiscovery(a,source)).items).toEqual([{id:target,name:'Target'}]);
  await expect(service.emergencyDiscovery(e,source)).rejects.toThrow();
  await expect(service.create(a,'EMERGENCY_TWO_MAN','bypass',[b,c,d])).rejects.toThrow();
  const request=await service.emergency(a,source,target);
  expect(request.members).toHaveLength(4);expect(request.members.find(m=>m.userId===b)?.role).toBe('SOURCE_PARTNER');
  expect(request.members.filter(m=>m.role==='TARGET_PARTNER')).toHaveLength(2);
  await expect(service.emergency(c,target,source)).rejects.toThrow();
  await expect(service.respond(e,request.id,true)).rejects.toThrow();
  for(const u of [b,c])expect((await service.respond(u,request.id,true)).status).toBe('PENDING');
  expect((await service.respond(d,request.id,true)).status).toBe('ACTIVE');
  expect(await db.match.count({where:{proposal:{OR:[{duoAId:source},{duoBId:source}]}}})).toBe(0);
 });
 it('withdrawal invalidates pending emergency; expiry and block prevent stale consent',async()=>{
  const [source,target]=await duos(),request=await service.emergency(a,source,target);
  await social.selectDuo(d,null);
  expect((await db.activity.findUniqueOrThrow({where:{id:request.id}})).status).toBe('CANCELLED');
  await expect(service.respond(b,request.id,true)).rejects.toThrow();expect((await service.emergencyDiscovery(a,source)).items).toEqual([]);
  const wing=await service.create(a,'WINGMAN','Wing',[b]);
  await db.activity.update({where:{id:wing.id},data:{expiresAt:new Date(Date.now()-1000)}});
  expect((await service.detail(b,wing.id)).status).toBe('EXPIRED');await expect(service.respond(b,wing.id,true)).rejects.toThrow();
  const setup=await service.create(a,'SETUP','Setup',[b,c]);await new SafetyService(db).block(b,c);await expect(service.detail(a,setup.id)).rejects.toThrow();
 });
});
