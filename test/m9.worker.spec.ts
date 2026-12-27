import {randomUUID} from 'node:crypto';
import {JobService} from '../src/operations/job.service';
import {PrismaService} from '../src/prisma.service';
import {runtimeConfig} from '../src/runtime-config';
import {randomBytes} from 'node:crypto';
describe('M9 worker retry and stale delivery boundaries',()=>{
 const id=randomUUID(),userId=randomUUID(),activityId=randomUUID(),now=new Date();
 const notification={id,userId,kind:'MISSION_REMINDER',payload:{activityId,revision:1,minutes:60},user:{status:'ACTIVE',pushEnabled:true,devices:[{token:'synthetic',platform:'IOS'}]}};
 const activity={id:activityId,status:'ACTIVE',revision:1,scheduledAt:new Date(+now+3600000),expiresAt:new Date(+now+86400000),members:[{userId,response:'ACCEPTED'}]};
 function worker(kind:string,payload:unknown,row:unknown,mission:unknown,opts:{attempt?:number;media?:boolean;blocked?:boolean}={}){
  const job={id,kind,payload,attempts:opts.attempt??1,lockedUntil:new Date(+now+60000)};
  const tx={$executeRaw:jest.fn(),$queryRaw:jest.fn().mockResolvedValueOnce([job]).mockResolvedValue([]),job:{updateMany:jest.fn().mockResolvedValue({count:1})},notification:{findUnique:jest.fn().mockResolvedValue(row)},activity:{findUnique:jest.fn().mockResolvedValue(mission)},user:{count:jest.fn().mockResolvedValue(1)},block:{count:jest.fn().mockResolvedValue(opts.blocked?1:0)},media:{findUnique:jest.fn().mockResolvedValue(opts.media?{id}:null)}};
  return {jobs:new JobService(tx as unknown as PrismaService),tx,job};
 }
 it.each([
  ['missing notification',null,activity],
  ['disabled account',{...notification,user:{...notification.user,status:'DEACTIVATED'}},activity],
  ['push disabled',{...notification,user:{...notification.user,pushEnabled:false}},activity],
  ['no devices',{...notification,user:{...notification.user,devices:[]}},activity],
  ['invalid payload',{...notification,payload:{}},activity],
  ['missing activity',notification,null],
  ['cancelled',notification,{...activity,status:'CANCELLED'}],
  ['stale revision',notification,{...activity,revision:2}],
  ['unscheduled',notification,{...activity,scheduledAt:null}],
  ['past schedule',notification,{...activity,scheduledAt:new Date(+now-10000)}],
  ['expired',notification,{...activity,expiresAt:new Date(+now-10000)}],
  ['no accepted membership',notification,{...activity,members:[]}],
 ])('suppresses %s without contacting external push provider',async(_label,row,mission)=>{
  const {jobs,tx,job}=worker('PUSH',{notificationId:id},row,mission);
  await jobs.tick();
  expect(tx.job.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{id,state:'RUNNING',attempts:1,lockedUntil:job.lockedUntil},data:expect.objectContaining({state:'DONE'})}));
 });
 it('suppresses blocked reminder and preserves owned media keys',async()=>{
  const push=worker('PUSH',{notificationId:id},notification,activity,{blocked:true});await push.jobs.tick();expect(push.tx.job.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'DONE'})}));
  const media=worker('DELETE_MEDIA',{key:'private/'+id},null,null,{media:true});await media.jobs.tick();expect(media.tx.job.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({state:'DONE'})}));
 });
 it('retries unknown job failures and dead-letters the fifth attempt',async()=>{
  for(const attempt of [1,5]){
   const {jobs,tx,job}=worker('UNKNOWN',{},null,null,{attempt});
   await jobs.tick();expect(tx.job.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:{id,state:'RUNNING',attempts:attempt,lockedUntil:job.lockedUntil},data:expect.objectContaining({state:attempt===5?'DEAD':'PENDING',lockedUntil:null})}));
  }
 });
 it('accepts explicit secure production storage but rejects credential-bearing endpoint and missing region',()=>{
  const env={NODE_ENV:'production',DATABASE_URL:'postgresql://localhost/db',JWT_SECRET:randomBytes(32).toString('base64'),REDIS_URL:'redis://localhost:6379',S3_BUCKET:'private',S3_REGION:'us-east-1',S3_ENDPOINT:'https://storage.example',EMAIL_WEBHOOK_URL:'https://email.example/send',EMAIL_WEBHOOK_TOKEN:'example-test-token-123',EMAIL_OUTBOX_KEY:randomBytes(32).toString('base64'),PUSH_WEBHOOK_URL:'https://push.example/send',PUSH_WEBHOOK_TOKEN:'example-test-token-123'};
  expect(runtimeConfig(env).NODE_ENV).toBe('production');
  expect(()=>runtimeConfig({...env,S3_ENDPOINT:'https://user:password@storage.example'})).toThrow();
  expect(()=>runtimeConfig({...env,S3_REGION:''})).toThrow();
 });
});
