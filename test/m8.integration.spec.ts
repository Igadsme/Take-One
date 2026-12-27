import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import * as argon2 from 'argon2';
import {PrismaService} from '../src/prisma.service';
import {ActivityService} from '../src/activities/activity.service';
import {ProgressionService} from '../src/operations/progression.service';
import {OperationsService} from '../src/operations/operations.service';
import {AdminService} from '../src/operations/admin.service';
import {SafetyService} from '../src/safety/safety.service';
import {ChatService} from '../src/communication/chat.service';
import {JobService} from '../src/operations/job.service';
jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M8 progression and operations (PostgreSQL)',()=>{
 let db:PrismaService,activities:ActivityService,progress:ProgressionService,ops:OperationsService,admin:AdminService,safety:SafetyService,a:string,b:string,staff:string,hash:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();hash=await argon2.hash('strong-test-password');activities=new ActivityService(db);progress=new ProgressionService(db);ops=new OperationsService(db);admin=new AdminService(db);safety=new SafetyService(db);});
 afterAll(async()=>{await db?.$disconnect();});
 beforeEach(async()=>{const users=await Promise.all(Array.from({length:3},(_,i)=>{const k=randomUUID();return db.user.create({data:{email:k+'@example.test',username:k,displayName:'M8 Fixture',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),role:i===2?'ADMIN':'USER',profile:{create:{interests:[]}}}});}));[a,b,staff]=users.map(u=>u.id);await db.friendship.create({data:{senderId:a,receiverId:b,status:'ACCEPTED'}});});
 it('keeps memories private and editable only by the owner, exports own records, erases them on account deletion',async()=>{
  const m=await activities.create(a,'MISSION','Coffee',[b]);await expect(progress.save(a,m.id,'Too soon')).rejects.toThrow();
  await activities.respond(b,m.id,true);await activities.transition(a,m.id,'COMPLETED');
  const memory=await progress.save(a,m.id,'Private note');expect((await progress.save(a,m.id,'Updated')).id).toBe(memory.id);
  expect((await progress.memories(b)).items).toEqual([]);await progress.remove(b,memory.id);expect((await progress.memories(a)).items[0].note).toBe('Updated');
  await expect(progress.save(staff,m.id,'Intruder')).rejects.toThrow();
  expect(await safety.export(a)).toMatchObject({memories:expect.arrayContaining([expect.objectContaining({note:'Updated'})])});
  await safety.remove(a,'strong-test-password');expect(await db.memory.count({where:{userId:a}})).toBe(0);
 });
 it('paginates notifications, enforces cursor ownership, reads all and manages devices without returning tokens',async()=>{
  const rows=await Promise.all(Array.from({length:53},()=>db.notification.create({data:{userId:a,kind:'TEST',payload:{}}})));
  const page=await ops.page(a);expect(page.items).toHaveLength(50);expect(page.nextCursor).toBeTruthy();expect((await ops.page(a,page.nextCursor!)).items).toHaveLength(3);
  await expect(ops.page(b,page.nextCursor!)).rejects.toThrow();await ops.read(b,rows[0].id);expect((await ops.unread(a)).count).toBe(53);
  expect(await ops.readAll(a)).toEqual({updated:53});expect((await ops.unread(a)).count).toBe(0);
  const device=await ops.device(a,'synthetic-device-'+randomUUID(),'IOS');expect(device).not.toHaveProperty('token');
  expect(await safety.export(a)).toMatchObject({devices:[expect.objectContaining({id:device.id,platform:'IOS'})]});
 });
 it('queues stale unattached media cleanup but never deletes attached media or fresh uploads',async()=>{
  const old=new Date(Date.now()-2*86400000);
  const media=await db.media.create({data:{ownerId:a,key:'private/'+randomUUID(),mime:'image/webp',size:1,purpose:'CHAT',createdAt:old}});
  const fresh=await db.media.create({data:{ownerId:a,key:'private/'+randomUUID(),mime:'image/webp',size:1,purpose:'CHAT'}});
  const attached=await db.media.create({data:{ownerId:a,key:'private/'+randomUUID(),mime:'image/webp',size:1,purpose:'CHAT',createdAt:old}});const chat=new ChatService(db);const conversation=await chat.open(a,b);await chat.send(a,conversation.id,'attached','',attached.id);
  await ops.tick();expect(await db.media.findUnique({where:{id:attached.id}})).toBeTruthy();expect(await db.media.findUnique({where:{id:media.id}})).toBeNull();expect(await db.media.findUnique({where:{id:fresh.id}})).toBeTruthy();
  expect(await db.job.findUnique({where:{dedupeKey:'media-delete:'+media.id}})).toBeTruthy();
 });
 it('role-gates metrics and redacted dead-letter listing, permits only replayable retries',async()=>{
  const job=await db.job.create({data:{kind:'DELETE_MEDIA',state:'DEAD',attempts:5,payload:{key:'private/'+randomUUID()}}});
  const email=await db.job.create({data:{kind:'ACCOUNT_EMAIL',state:'DEAD',attempts:5,payload:{}}});
  await expect(admin.metrics(a)).rejects.toThrow();await expect(admin.jobs(a)).rejects.toThrow();await expect(admin.audit(a)).rejects.toThrow();await expect(admin.retry(a,job.id)).rejects.toThrow();
  const metrics=await admin.metrics(staff);expect(metrics.jobs).toEqual(expect.arrayContaining([expect.objectContaining({kind:'DELETE_MEDIA',state:'DEAD'})]));
  const page=await admin.jobs(staff);expect(page.items.find(j=>j.id===job.id)).not.toHaveProperty('payload');
  await expect(admin.retry(staff,email.id)).rejects.toThrow();expect(await admin.retry(staff,job.id)).toEqual({id:job.id,state:'PENDING'});
  expect((await admin.audit(staff)).items).toContainEqual(expect.objectContaining({actorId:staff,targetId:job.id,action:'RETRY_DEAD_JOB'}));
 });
 it('dead-letters exhausted crashed leases and delivers push through configured test webhook with stable idempotency key',async()=>{
  const env={...process.env},requests:{id:string;body:Record<string,unknown>}[]=[];
  const server=createServer((req,res)=>{let body='';req.on('data',x=>body+=x);req.on('end',()=>{requests.push({id:String(req.headers['idempotency-key']),body:JSON.parse(body)});res.writeHead(200).end();});});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
   process.env.NODE_ENV='test';process.env.PUSH_WEBHOOK_URL='http://127.0.0.1:'+((server.address() as {port:number}).port);process.env.PUSH_WEBHOOK_TOKEN='synthetic-test-push-token';
   await ops.preferences(a,true);await ops.device(a,'synthetic-token-'+randomUUID(),'ANDROID');
   const n=await db.notification.create({data:{userId:a,kind:'TEST',payload:{secret:'never forwarded'}}});
   const j=await db.job.create({data:{kind:'PUSH',payload:{notificationId:n.id},dedupeKey:'push:'+n.id}});
   const expired=await db.job.create({data:{kind:'ACCOUNT_EMAIL',state:'RUNNING',attempts:5,lockedUntil:new Date(Date.now()-10000),payload:{sealed:'fixture'}}});
   const worker=new JobService(db);
   for(let i=0;i<5&&(await db.job.findUniqueOrThrow({where:{id:j.id}})).state!=='DONE';i++)await worker.tick();
   expect((await db.job.findUniqueOrThrow({where:{id:j.id}})).state).toBe('DONE');expect(requests.find(r=>r.id===j.id)?.body).toMatchObject({notificationId:n.id,kind:'TEST'});expect(JSON.stringify(requests)).not.toContain('never forwarded');
   expect(await db.job.findUniqueOrThrow({where:{id:expired.id}})).toMatchObject({state:'DEAD',payload:{},lockedUntil:null});
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));process.env=env;}
 });
});
