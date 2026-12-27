import {randomUUID} from 'node:crypto';
import {PrismaService} from '../src/prisma.service';
import {ActivityService} from '../src/activities/activity.service';
import {deliverMissionReminder} from '../src/activities/mission-reminders';
import {JobService} from '../src/operations/job.service';
import {SafetyService} from '../src/safety/safety.service';
import {atomic} from '../src/common/policy';
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M7 Mission Control (PostgreSQL)',()=>{
 let db:PrismaService,service:ActivityService,a:string,b:string,c:string,d:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();service=new ActivityService(db);});
 afterAll(async()=>{await db?.$disconnect();});
 beforeEach(async()=>{const users=await Promise.all(Array.from({length:4},()=>{const k=randomUUID();return db.user.create({data:{email:k+'@example.test',username:k,displayName:'M7 Fixture',passwordHash:'fixture-not-a-real-password',dateOfBirth:new Date('1990-01-01'),profile:{create:{interests:[]}}}});}));[a,b,c,d]=users.map(u=>u.id);
  await db.friendship.createMany({data:[{senderId:a,receiverId:b,status:'ACCEPTED'},{senderId:a,receiverId:c,status:'ACCEPTED'}]});});
 const schedule=()=>new Date(Date.now()+2*86400000);
 async function active(){const mission=await service.create(a,'MISSION','Coffee',[b,c],schedule(),'Venue');await service.respond(b,mission.id,true,mission.revision);await service.respond(c,mission.id,true,mission.revision);return mission;}
 it('requires current schedule consent, schedules exactly two durable reminders after everyone accepts',async()=>{
  const m=await service.create(a,'MISSION','Coffee',[b,c],schedule(),'Public venue');
  expect((await service.detail(b,m.id)).place).toBe('Public venue');
  await expect(service.respond(b,m.id,true)).rejects.toThrow();
  await expect(service.respond(d,m.id,true,m.revision)).rejects.toThrow();
  await service.respond(b,m.id,true,m.revision);
  expect(await db.job.count({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}}})).toBe(0);
  await service.respond(c,m.id,true,m.revision);
  const jobs=await db.job.findMany({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}},orderBy:{runAt:'asc'}});
  expect(jobs).toHaveLength(2);expect(jobs.map(j=>Math.round((+m.scheduledAt!-+j.runAt)/60000))).toEqual([1440,60]);
  await expect(service.respond(c,m.id,true,m.revision)).rejects.toThrow();
 });
 it('reschedules atomically, invalidates older consent and reminders, reopens task completion',async()=>{
  const m=await active(),task=await service.task(a,m.id,b,'Confirm table');await service.done(b,m.id,task.id);
  const poll=await service.poll(a,m.id,'Time?',['AM','PM']);await service.vote(b,m.id,poll.id,0);
  const next=await service.reschedule(a,m.id,new Date(Date.now()+3*86400000),'New venue');expect(next.revision).toBe(2);expect(next.status).toBe('PENDING');
  expect(await db.job.count({where:{kind:'MISSION_REMINDER',state:'PENDING',payload:{path:['activityId'],equals:m.id}}})).toBe(0);
  await expect(service.respond(b,m.id,true,1)).rejects.toThrow();await expect(service.done(b,m.id,task.id)).rejects.toThrow();
  await service.respond(b,m.id,true,2);await service.respond(c,m.id,true,2);
  expect((await db.activityTask.findUniqueOrThrow({where:{id:task.id}})).completedAt).toBeNull();
  await expect(service.vote(b,m.id,poll.id,0)).rejects.toThrow();
  expect(await db.job.count({where:{kind:'MISSION_REMINDER',state:'PENDING',payload:{path:['activityId'],equals:m.id}}})).toBe(2);
 });
 it('creates reminder notifications once on replay and suppresses stale/blocked/expired reminders',async()=>{
  const m=await active(),at=new Date(+m.scheduledAt!-1440*60000+10),payload={activityId:m.id,revision:1,minutes:1440};
  await atomic(db,tx=>deliverMissionReminder(tx,payload,at));await atomic(db,tx=>deliverMissionReminder(tx,payload,at));
  expect(await db.notification.count({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}}})).toBe(3);
  await atomic(db,tx=>deliverMissionReminder(tx,{...payload,revision:2},at));await new SafetyService(db).block(b,c);
  await atomic(db,tx=>deliverMissionReminder(tx,{...payload,minutes:60},new Date(+m.scheduledAt!-59900)));
  expect(await db.notification.count({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}}})).toBe(3);
 });
 it('executes due reminders from the persistent job worker',async()=>{
  const m=await active(),scheduledAt=new Date(Date.now()+3500000);
  await db.activity.update({where:{id:m.id},data:{scheduledAt}});
  await db.job.updateMany({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}},data:{state:'DONE'}});
  const job=await db.job.create({data:{kind:'MISSION_REMINDER',payload:{activityId:m.id,revision:1,minutes:60},runAt:new Date(Date.now()-1000),dedupeKey:'m7-test:'+m.id}});
  const worker=new JobService(db);for(let i=0;i<5&&(await db.job.findUniqueOrThrow({where:{id:job.id}})).state!=='DONE';i++)await worker.tick();
  expect((await db.job.findUniqueOrThrow({where:{id:job.id}})).state).toBe('DONE');
  expect(await db.notification.count({where:{kind:'MISSION_REMINDER',payload:{path:['activityId'],equals:m.id}}})).toBe(3);
 });
 it('enforces collaboration roles, poll closure, private individual votes and debriefs',async()=>{
  const m=await active();
  await expect(service.poll(b,m.id,'No',['yes','no'])).rejects.toThrow();
  await expect(service.poll(a,m.id,'No',['yes',' YES '])).rejects.toThrow();
  const p=await service.poll(a,m.id,'When?',['One','Two']);await service.vote(b,m.id,p.id,1);
  const view=await service.detail(c,m.id);expect(view.polls[0]).toMatchObject({ownChoice:null,counts:[0,1]});expect(view.polls[0]).not.toHaveProperty('votes');
  await expect(service.closePoll(b,m.id,p.id)).rejects.toThrow();await service.closePoll(a,m.id,p.id);await expect(service.vote(b,m.id,p.id,0)).rejects.toThrow();
  await expect(service.task(b,m.id,c,'Unsolicited')).rejects.toThrow();const t=await service.task(b,m.id,b,'My task');await service.done(b,m.id,t.id);const date=(await db.activityTask.findUniqueOrThrow({where:{id:t.id}})).completedAt;
  await service.done(b,m.id,t.id);expect((await db.activityTask.findUniqueOrThrow({where:{id:t.id}})).completedAt).toEqual(date);
  await expect(service.feedback(b,m.id,'Early')).rejects.toThrow();await service.transition(a,m.id,'COMPLETED');await service.feedback(b,m.id,'Private debrief');
  expect((await service.detail(b,m.id)).ownFeedback).toBe('Private debrief');expect((await service.detail(a,m.id)).ownFeedback).toBeNull();
  expect(await service.stats(b)).toMatchObject({completed:1,byMode:{MISSION:1},achievements:['FIRST_MISSION']});
 });
 it('calendar escapes injected property lines, is private, and expires on cancellation',async()=>{
  const m=await service.create(a,'MISSION','Coffee\r\nATTENDEE:bad',[b],schedule(),'Venue; room, 1');
  await expect(service.calendar(b,m.id)).rejects.toThrow();await service.respond(b,m.id,true,1);
  const ics=await service.calendar(b,m.id);expect(ics).toContain('SUMMARY:Coffee\\nATTENDEE:bad');expect(ics).toContain('LOCATION:Venue\\; room\\, 1');expect(ics).toContain('SEQUENCE:1');
  await expect(service.calendar(d,m.id)).rejects.toThrow();await service.transition(a,m.id,'CANCELLED');await expect(service.calendar(b,m.id)).rejects.toThrow();
 });
});
