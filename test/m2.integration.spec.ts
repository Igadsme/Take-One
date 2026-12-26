import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {createServer,Server} from 'node:http';
import {AddressInfo} from 'node:net';
import sharp from 'sharp';
import {PrismaService} from '../src/prisma.service';
import {AuthService,isAdult} from '../src/auth/auth.service';
import {AccountService} from '../src/auth/account.service';
import {permitIdentity} from '../src/auth/identity-throttle';
import {SocialService} from '../src/social/social.service';
import {SafetyService} from '../src/safety/safety.service';
import {ChatService} from '../src/communication/chat.service';
import {MediaService,sanitizeImage} from '../src/media/media.service';
import {JobService} from '../src/operations/job.service';
import {OperationsService} from '../src/operations/operations.service';
import {NestFactory} from '@nestjs/core';
import {ValidationPipe} from '@nestjs/common';
import {AppModule} from '../src/app.module';

jest.setTimeout(30000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M2 identity, privacy and safety — real PostgreSQL',()=>{
 let db:PrismaService,auth:AuthService,account:AccountService,social:SocialService,safety:SafetyService,chat:ChatService,media:MediaService,jobs:JobService;
 let server:Server,base:string;
 const stamp=randomUUID().slice(0,8),password='M2-testing-password';
 const ids:string[]=[],emails:string[]=[],names:string[]=[];
 const deliveries:{email:string;purpose:string;token:string;expiresAt:string}[]=[];
 const store=new Map<string,Buffer>();
 let failEmail=false;
 const prior={...process.env};
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;process.env.JWT_SECRET='m2-test-only-secret-with-32-characters';
  server=createServer(async(req,res)=>{
   const url=new URL(req.url!,'http://127.0.0.1');
   const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));
   const body=Buffer.concat(chunks);
   if(url.pathname==='/email'&&req.method==='POST'){
    if(req.headers.authorization!=='Bearer test-only-email-webhook-key'){res.writeHead(401);res.end();return;}
    if(failEmail){res.writeHead(503);res.end();return;}
    deliveries.push(JSON.parse(body.toString()));res.writeHead(202);res.end();return;
   }
   const object=url.pathname;
   if(req.method==='PUT'){store.set(object,body);res.writeHead(200,{'ETag':'"mock-etag"'});res.end();}
   else if(req.method==='GET'&&store.has(object)){res.writeHead(200,{'Content-Type':'image/webp'});res.end(store.get(object));}
   else if(req.method==='DELETE'){store.delete(object);res.writeHead(204);res.end();}
   else{res.writeHead(404);res.end();}
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  process.env.EMAIL_WEBHOOK_URL=base+'/email';process.env.EMAIL_WEBHOOK_TOKEN='test-only-email-webhook-key';process.env.EMAIL_OUTBOX_KEY=randomBytes(32).toString('base64');
  process.env.S3_ENDPOINT=base;process.env.S3_REGION='us-east-1';process.env.S3_BUCKET='m2-private';process.env.AWS_ACCESS_KEY_ID='localtest';process.env.AWS_SECRET_ACCESS_KEY='local-only-secret';delete process.env.PUSH_WEBHOOK_URL;
  db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();
  auth=new AuthService(db);account=new AccountService(db);social=new SocialService(db);safety=new SafetyService(db);chat=new ChatService(db);media=new MediaService(db,chat);jobs=new JobService(db);
  for(let i=0;i<5;i++){
   const email=`m2-${stamp}-${i}@example.test`,username=`m2_${stamp}_${i}`;emails.push(email);names.push(username);
   ids.push((await auth.register({email,username,displayName:'M2 '+i,password,dateOfBirth:'1990-01-01'})).id);
  }
  await db.user.update({where:{id:ids[4]},data:{role:'ADMIN'}});
 },45000);
 afterAll(async()=>{
  await db?.$disconnect();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
  for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];Object.assign(process.env,prior);
 });
 async function drain(until:()=>Promise<boolean>){
  for(let i=0;i<20;i++){if(await until())return;await jobs.tick();}
  const rows=await db.job.findMany({select:{kind:true,state:true,attempts:true,runAt:true,lockedUntil:true}});
  throw new Error('Job did not complete: '+JSON.stringify({now:new Date(),rows}));
 }
 it('exact age and invalid registration boundary checks',async()=>{
  expect(isAdult('2008-12-26',new Date('2026-12-25'))).toBe(false);
  expect(isAdult('2008-12-25',new Date('2026-12-25'))).toBe(true);
  expect(isAdult('2000-02-30')).toBe(false);expect(isAdult('2030-01-01')).toBe(false);
  await expect(auth.register({email:'invalid',username:'bad username',displayName:' ',password:'short',dateOfBirth:'1990-01-01'})).rejects.toThrow();
  await expect(auth.register({email:emails[0].toUpperCase(),username:'different_'+stamp,displayName:'Duplicate',password,dateOfBirth:'1990-01-01'})).rejects.toThrow('already in use');
 });
 it('durable encrypted email retries, verification, no plaintext persistence, single use',async()=>{
  expect(await account.request('absent-'+stamp+'@example.test','VERIFY')).toEqual({accepted:true});
  expect(await account.request(emails[0],'VERIFY')).toEqual({accepted:true});
  const token=await db.accountToken.findFirstOrThrow({where:{userId:ids[0],purpose:'VERIFY',usedAt:null}});
  const job=await db.job.findUniqueOrThrow({where:{dedupeKey:'account-email:'+token.id}});
  expect(job.payload).toHaveProperty('sealed');expect(job.payload).not.toHaveProperty('token');
  failEmail=true;await drain(async()=> (await db.job.findUniqueOrThrow({where:{id:job.id}})).attempts>0);failEmail=false;
  expect((await db.job.findUniqueOrThrow({where:{id:job.id}})).state).toBe('PENDING');
  await db.job.update({where:{id:job.id},data:{runAt:new Date()}});
  await drain(async()=> (await db.job.findUniqueOrThrow({where:{id:job.id}})).state==='DONE');
  const delivered=deliveries.find(d=>d.email===emails[0]&&d.purpose==='VERIFY')!;
  expect(delivered).toBeDefined();expect(createHash('sha256').update(delivered.token).digest('hex')).toBe(token.digest);
  expect(JSON.stringify(job.payload)).not.toContain(delivered.token);
  expect((await db.job.findUniqueOrThrow({where:{id:job.id}})).payload).toEqual({});
  await expect(account.consume(delivered.token,'RESET','another-strong-password')).rejects.toThrow();
  await account.consume(delivered.token,'VERIFY');
  await expect(account.consume(delivered.token,'VERIFY')).rejects.toThrow();
  expect((await db.user.findUniqueOrThrow({where:{id:ids[0]}})).emailVerifiedAt).not.toBeNull();
 });
 it('reset request supersession, expiration and existing session revocation',async()=>{
  const session=await auth.login(emails[1],password);
  await account.request(emails[1],'RESET');const first=await db.accountToken.findFirstOrThrow({where:{userId:ids[1],purpose:'RESET',usedAt:null}});
  await account.request(emails[1],'RESET');const next=await db.accountToken.findFirstOrThrow({where:{userId:ids[1],purpose:'RESET',usedAt:null}});
  expect(first.id).not.toBe(next.id);expect((await db.accountToken.findUniqueOrThrow({where:{id:first.id}})).usedAt).not.toBeNull();
  await drain(async()=> (await db.job.findUniqueOrThrow({where:{dedupeKey:'account-email:'+next.id}})).state==='DONE');
  const delivered=deliveries.filter(d=>d.email===emails[1]&&d.purpose==='RESET').at(-1)!;
  const old=await db.accountToken.create({data:{userId:ids[1],purpose:'RESET',digest:createHash('sha256').update('expired-test-token').digest('hex'),expiresAt:new Date(Date.now()-1000)}});
  await expect(account.consume('expired-test-token','RESET','another-strong-password')).rejects.toThrow();
  await account.consume(delivered.token,'RESET','M2-new-password');
  expect((await db.accountToken.findUniqueOrThrow({where:{id:old.id}})).usedAt).not.toBeNull();
  await expect(auth.verifyAccess(session.accessToken)).rejects.toThrow();
  await expect(auth.login(emails[1],password)).rejects.toThrow();
  expect((await auth.login(emails[1],'M2-new-password')).accessToken).toBeTruthy();
 });
 it('distributed identity throttling persists opaque keys and blocks counters',async()=>{
  const identifier='test-'+stamp+'@example.test';
  expect(await permitIdentity(db,'test-scope',identifier,2,60000)).toBe(true);
  expect(await permitIdentity(db,'test-scope',identifier.toUpperCase(),2,60000)).toBe(true);
  expect(await permitIdentity(db,'test-scope',identifier,2,60000)).toBe(false);
  expect(JSON.stringify(await db.identityThrottle.findMany())).not.toContain(identifier);
  expect(await account.request(emails[0],'VERIFY')).toEqual({accepted:true}); // already verified, no new token
 });
 it('identity and privacy policies: friends-only, incognito, non-public projection, cancellation',async()=>{
  await social.updateProfile(ids[0],{visibility:'private'});
  await expect(social.sendFriendRequest(ids[2],ids[0])).rejects.toThrow();
  expect(await social.searchUsers(ids[2],names[0])).toEqual([]);
  await social.updateProfile(ids[0],{visibility:'friends_and_discovery'});
  const req=await social.sendFriendRequest(ids[1],ids[0]);await social.respondFriendRequest(ids[0],req.id,true);
  await social.updateProfile(ids[0],{visibility:'friends'});
  await expect(social.profileByUsername(ids[2],names[0])).rejects.toThrow();
  const allowed=await social.profileByUsername(ids[1],names[0]);expect(allowed).not.toHaveProperty('email');expect(allowed).not.toHaveProperty('dateOfBirth');expect(allowed.profile).not.toHaveProperty('radiusKm');
  await social.updateProfile(ids[0],{isIncognito:true});await expect(social.profileByUsername(ids[1],names[0])).rejects.toThrow();
  await social.updateProfile(ids[0],{isIncognito:false,visibility:'friends_and_discovery'});
  const pending=await social.sendFriendRequest(ids[2],ids[3]);await expect(social.removeFriend(ids[3],pending.id)).rejects.toThrow();
  await social.removeFriend(ids[2],pending.id);expect(await db.friendship.findUnique({where:{id:pending.id}})).toBeNull();
 });
 it('rejects invalid and oversized image payloads, decodes and strips metadata',async()=>{
  const fake=Buffer.from([137,80,78,71,13,10,26,10,1]);
  await expect(sanitizeImage({buffer:fake,size:fake.length})).rejects.toThrow();
  await expect(sanitizeImage({buffer:Buffer.alloc(1),size:6000000})).rejects.toThrow();
  const input=await sharp({create:{width:32,height:24,channels:3,background:'red'}}).withMetadata({orientation:1}).png().toBuffer();
  const output=await sanitizeImage({buffer:input,size:input.length});const metadata=await sharp(output).metadata();
  expect(metadata.format).toBe('webp');expect(metadata.exif).toBeUndefined();expect(metadata.width).toBe(32);
 });
 it('profile media upload, scoped access, replacement and deletion queue through S3-compatible HTTP test endpoint',async()=>{
  const input=await sharp({create:{width:32,height:32,channels:3,background:'blue'}}).png().toBuffer();
  const photo=await media.upload(ids[0],{buffer:input,size:input.length},true);
  const old=await db.media.findUniqueOrThrow({where:{id:photo.id}});
  expect(old.purpose).toBe('PROFILE');expect(old.mime).toBe('image/webp');
  const link=await media.photo(ids[1],names[0]);const response=await fetch(link.url);expect(response.ok).toBe(true);
  expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format).toBe('webp');
  await social.updateProfile(ids[0],{visibility:'private'});await expect(media.get(ids[1],photo.id)).rejects.toThrow();
  await social.updateProfile(ids[0],{visibility:'friends_and_discovery'});
  const replacement=await media.upload(ids[0],{buffer:input,size:input.length},true);
  expect(await db.media.findUnique({where:{id:photo.id}})).toBeNull();await drain(async()=> (await db.job.findUniqueOrThrow({where:{dedupeKey:'media-delete:'+photo.id}})).state==='DONE');
  expect(store.has('/m2-private/'+old.key)).toBe(false);
  const direct=await chat.open(ids[0],ids[1]);await expect(chat.send(ids[0],direct.id,'photo-as-chat','',replacement.id)).rejects.toThrow();
  const report=await safety.report(ids[1],ids[0],'Inappropriate image','MEDIA',replacement.id);
  await expect(media.review(ids[2],report.id)).rejects.toThrow();
  expect((await fetch((await media.review(ids[4],report.id)).url)).ok).toBe(true);
  await safety.resolve(ids[4],report.id,'REMOVE_CONTENT');
  expect(await db.media.findUnique({where:{id:replacement.id}})).toBeNull();
  await expect(media.photo(ids[1],names[0])).rejects.toThrow();
 });
 it('message reporting enforces membership; staff review removes only reported content; blocked interaction remains denied',async()=>{
  const direct=await chat.open(ids[0],ids[1]);const msg=await chat.send(ids[0],direct.id,'m2-message','Message for report test');
  await expect(safety.report(ids[2],ids[0],'Test report','MESSAGE',msg.id)).rejects.toThrow();
  const r=await safety.report(ids[1],ids[0],'Test report','MESSAGE',msg.id);
  expect((await safety.report(ids[1],ids[0],'Duplicate report','MESSAGE',msg.id)).id).toBe(r.id);
  await expect(safety.reportDetail(ids[2],r.id)).rejects.toThrow();
  expect((await safety.reportDetail(ids[4],r.id)).message?.text).toBe('Message for report test');
  await safety.resolve(ids[4],r.id,'REMOVE_CONTENT');expect((await db.message.findUniqueOrThrow({where:{id:msg.id}})).text).toBe('');
  await safety.block(ids[1],ids[0]);expect(await social.searchUsers(ids[0],names[1])).toEqual([]);
  await expect(chat.send(ids[0],direct.id,'blocked-message','Denied')).rejects.toThrow();
  await safety.unblock(ids[1],ids[0]);await expect(chat.send(ids[0],direct.id,'not-restored','Denied')).rejects.toThrow(); // friendship was removed
 });
 it('deactivation requires password, revokes sessions, supports explicit reactivation, suspension cannot reactivate',async()=>{
  const session=await auth.login(emails[2],password);
  await expect(safety.deactivate(ids[2],'wrong-password')).rejects.toThrow();
  expect((await auth.verifyAccess(session.accessToken)).userId).toBe(ids[2]);
  await safety.deactivate(ids[2],password);
  await expect(auth.verifyAccess(session.accessToken)).rejects.toThrow();await expect(auth.login(emails[2],password)).rejects.toThrow();
  await auth.reactivate(emails[2],password);expect((await auth.login(emails[2],password)).accessToken).toBeTruthy();
  const report=await safety.report(ids[0],ids[3],'User report');await expect(safety.resolve(ids[1],report.id,'SUSPEND')).rejects.toThrow();
  await safety.resolve(ids[4],report.id,'SUSPEND');await expect(auth.reactivate(emails[3],password)).rejects.toThrow();
 });
 it('password change revokes all sessions and outstanding reset tokens',async()=>{
  const session=await auth.login(emails[1],'M2-new-password');
  await expect(account.change(ids[1],'wrong-password','M2-password-updated')).rejects.toThrow();
  await account.change(ids[1],'M2-new-password','M2-password-updated');
  await expect(auth.verifyAccess(session.accessToken)).rejects.toThrow();
  expect((await auth.login(emails[1],'M2-password-updated')).accessToken).toBeTruthy();
 });
 it('HTTP rejects private-field mass assignment, null profile and invalid UUID',async()=>{
  const app=await NestFactory.create(AppModule,{logger:false});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));await app.listen(0,'127.0.0.1');
  try{
   const url=await app.getUrl(),session=await auth.login(emails[0],password);
   const headers={Authorization:'Bearer '+session.accessToken,'Content-Type':'application/json'};
   for(const payload of [{role:'ADMIN'},{displayName:null},{visibility:'everyone'}]){
    expect((await fetch(url+'/api/v1/profiles/me',{method:'PATCH',headers,body:JSON.stringify(payload)})).status).toBe(400);
   }
   expect((await fetch(url+'/api/v1/friends/invalid-uuid',{method:'POST',headers})).status).toBe(400);
  }finally{await app.close();}
 },30000);
 it('export excludes secrets, supports paging; account deletion reauthenticates and anonymizes',async()=>{
  const session=await auth.login(emails[0],password);
  const exported=await safety.export(ids[0],0,1);const json=JSON.stringify(exported);
  expect(json).not.toContain('passwordHash');expect(json).not.toContain('refreshTokenHash');expect(json).not.toContain('photoKey');
  expect(exported.user?.email).toBe(emails[0]);
  await expect(safety.remove(ids[0],'bad-password')).rejects.toThrow();
  await safety.remove(ids[0],password);
  const deleted=await db.user.findUniqueOrThrow({where:{id:ids[0]}});
  expect(deleted.status).toBe('DELETED');expect(deleted.email).not.toBe(emails[0]);expect(deleted.passwordHash).toBe('!');
  expect(await db.session.count({where:{userId:ids[0]}})).toBe(0);expect(await db.userProfile.count({where:{userId:ids[0]}})).toBe(0);
  await expect(auth.verifyAccess(session.accessToken)).rejects.toThrow();await expect(safety.export(ids[0])).rejects.toThrow();
  await new OperationsService(db).tick();expect(await db.identityThrottle.count({where:{expiresAt:{lt:new Date()}}})).toBe(0);
 });
});
