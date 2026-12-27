import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import {AuthService,isAdult} from '../src/auth/auth.service';
import {PrismaService} from '../src/prisma.service';
import {MatchingService,eligible} from '../src/matching/matching.service';
import {MatchVoteChoice,Activity} from '@prisma/client';
import {ChatService} from '../src/communication/chat.service';
import {ActivityService} from '../src/activities/activity.service';
import {scheduleMissionReminders,deliverMissionReminder} from '../src/activities/mission-reminders';
import {DB} from '../src/common/policy';
import {AdminService} from '../src/operations/admin.service';
import {ProgressionService} from '../src/operations/progression.service';
import {OperationsService} from '../src/operations/operations.service';
const cast=(value:unknown)=>value as PrismaService;
const userId=randomUUID(),other=randomUUID(),id=randomUUID();
const prisma=(tx:Record<string,unknown>)=>cast({...tx,$transaction:jest.fn(async(fn:(t:unknown)=>unknown)=>fn(tx))});
const env={...process.env};
beforeAll(()=>{process.env.DATABASE_URL='postgresql://localhost/synthetic_test';process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';});
afterAll(()=>{process.env=env;});
describe('M9 authorization and degraded-state regression',()=>{
 it('rejects malformed birthdates, registration uniqueness race, invalid refresh/session claims and revoked sessions',async()=>{
  expect(isAdult('invalid')).toBe(false);
  const error=Object.assign(new Error('duplicate'),{code:'P2002'});
  const tx={user:{findFirst:jest.fn().mockResolvedValue(null),create:jest.fn().mockRejectedValueOnce(error).mockRejectedValueOnce(new Error('DB failure'))},session:{findUnique:jest.fn().mockResolvedValue({revokedAt:new Date(),user:{status:'ACTIVE'}}),updateMany:jest.fn().mockResolvedValue({count:1})}};
  const auth=new AuthService(prisma(tx)),input={email:'test@example.test',username:'test_user',displayName:'Test',password:'strong-test-password',dateOfBirth:'1990-01-01'};
  await expect(auth.register(input)).rejects.toThrow('already in use');await expect(auth.register(input)).rejects.toThrow('DB failure');
  await expect(auth.login(input.email,'x'.repeat(129))).rejects.toThrow();
  await expect(auth.reactivate(input.email,'x'.repeat(129))).rejects.toThrow();
  await expect(auth.refresh('','invalid')).rejects.toThrow();await expect(auth.refresh('fixture',id)).rejects.toThrow();
  const bad=jwt.sign({typ:'refresh',sid:id},process.env.JWT_SECRET!,{subject:userId,issuer:'take-one-api',audience:'take-one-mobile'});await expect(auth.verifyAccess(bad)).rejects.toThrow();
  await expect(auth.logout(userId,'invalid')).rejects.toThrow();await auth.logoutAll(userId);expect(tx.session.updateMany).toHaveBeenCalledWith({where:{userId,revokedAt:null},data:{revokedAt:expect.any(Date)}});
 });
 it('rejects account identity changes during password verification',async()=>{
  const hash=await argon2.hash('strong-test-password');
  const tx={identityThrottle:{upsert:jest.fn().mockResolvedValue({attempts:1})},user:{findUnique:jest.fn().mockResolvedValueOnce({id:userId,status:'ACTIVE',passwordHash:hash}).mockResolvedValueOnce({status:'ACTIVE',passwordHash:'changed'}).mockResolvedValueOnce({id:userId,status:'DEACTIVATED',passwordHash:hash}),updateMany:jest.fn().mockResolvedValue({count:0})}};
  const auth=new AuthService(prisma(tx));await expect(auth.login('x@example.test','strong-test-password')).rejects.toThrow();await expect(auth.reactivate('x@example.test','strong-test-password')).rejects.toThrow();
 });
 it('rejects malformed votes and inactive duo eligibility',async()=>{
  expect(eligible({status:'PENDING',members:[]} as unknown as Parameters<typeof eligible>[0],new Date())).toBe(false);
  await expect(new MatchingService(cast({})).vote(userId,id,'INVALID' as MatchVoteChoice)).rejects.toThrow('Invalid vote');
 });
 it('denies invalid conversation opens, unknown cursor and malformed sends, receipt and sync',async()=>{
  const tx={conversation:{findUnique:jest.fn().mockResolvedValue({id,kind:'DIRECT',members:[{userId},{userId:other}],lastSequence:0,match:null})},user:{count:jest.fn().mockResolvedValue(2)},block:{count:jest.fn().mockResolvedValue(0)},friendship:{findFirst:jest.fn().mockResolvedValueOnce(null).mockResolvedValue({id})},message:{findFirst:jest.fn().mockResolvedValueOnce(null).mockResolvedValue({sequence:1}),findMany:jest.fn().mockResolvedValue([])}};
  const chat=new ChatService(prisma(tx));
  await expect(chat.open(userId,userId)).rejects.toThrow();await expect(chat.open(userId,other)).rejects.toThrow();
  await expect(chat.send(userId,id,'','')).rejects.toThrow();await expect(chat.sync(userId,id,-1)).rejects.toThrow();await expect(chat.read(userId,id,'invalid')).rejects.toThrow();await expect(chat.history(userId,id,randomUUID())).rejects.toThrow();
  expect(await chat.history(userId,id,randomUUID())).toEqual({items:[],nextCursor:null});
 });
 it('rejects stale relationships, invalid schedules and enforces collaboration limits without a write',async()=>{
  const base={id,mode:'MISSION',status:'ACTIVE',ownerId:userId,expiresAt:new Date(Date.now()+86400000),revision:1,members:[{userId,response:'ACCEPTED'},{userId:other,response:'ACCEPTED'}],scheduledAt:null};
  const tx={activity:{findUnique:jest.fn().mockResolvedValue(base)},user:{count:jest.fn().mockResolvedValue(2)},block:{count:jest.fn().mockResolvedValue(0)},poll:{count:jest.fn().mockResolvedValue(50),findFirst:jest.fn().mockResolvedValue(null)},activityTask:{count:jest.fn().mockResolvedValue(100)}};
  const service=new ActivityService(prisma(tx));
  await expect(service.create(userId,'MISSION','Invalid',[userId])).rejects.toThrow();
  await expect(service.reschedule(userId,id,new Date('invalid'))).rejects.toThrow();
  await expect(service.emergencyDiscovery(userId,id,'invalid')).rejects.toThrow();
  await expect(service.poll(userId,id,'Cap',['A','B'])).rejects.toThrow('Poll limit');
  await expect(service.vote(userId,id,randomUUID(),-1)).rejects.toThrow();await expect(service.closePoll(userId,id,randomUUID())).rejects.toThrow();
  await expect(service.task(userId,id,other,' ')).rejects.toThrow();await expect(service.task(userId,id,other,'Cap')).rejects.toThrow('Task limit');
  await expect(service.feedback(userId,id,'x'.repeat(1001))).rejects.toThrow();
 });
 it('does not schedule elapsed reminder offsets or deliver premature reminders',async()=>{
  const a={id,revision:1,mode:'MISSION',status:'ACTIVE',scheduledAt:new Date(Date.now()+30*60000),expiresAt:new Date(Date.now()+86400000),members:[{userId,response:'ACCEPTED'}]} as unknown as Activity;
  const tx={job:{upsert:jest.fn()},activity:{findUnique:jest.fn().mockResolvedValue({...a,scheduledAt:new Date(Date.now()+2*86400000)})}};
  await scheduleMissionReminders(tx as unknown as DB,a);expect(tx.job.upsert).not.toHaveBeenCalled();
  await deliverMissionReminder(tx as unknown as DB,{activityId:id,revision:1,minutes:60});
  await expect(deliverMissionReminder(tx as unknown as DB,{activityId:id,revision:1,minutes:500})).rejects.toThrow();
 });
 it('validates pagination, private memory content, and unavailable dead job targets',async()=>{
  const tx={user:{findFirst:jest.fn().mockResolvedValue({id:userId})},job:{findUnique:jest.fn().mockResolvedValue(null)}};
  const admin=new AdminService(prisma(tx)),progress=new ProgressionService(prisma(tx)),ops=new OperationsService(prisma(tx));
  await expect(admin.jobs(userId,'bad')).rejects.toThrow();await expect(admin.audit(userId,'bad')).rejects.toThrow();await expect(admin.retry(userId,id)).rejects.toThrow();
  await expect(progress.memories(userId,'bad')).rejects.toThrow();await expect(progress.save(userId,id,' ')).rejects.toThrow();await expect(ops.page(userId,'bad')).rejects.toThrow();
 });
});
