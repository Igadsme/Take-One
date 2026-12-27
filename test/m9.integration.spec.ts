import {randomUUID} from 'node:crypto';
import * as argon2 from 'argon2';
import {NestFactory} from '@nestjs/core';
import {ValidationPipe} from '@nestjs/common';
import {AppModule} from '../src/app.module';
import {PrismaService} from '../src/prisma.service';
import {ChatService} from '../src/communication/chat.service';
import {AuthService} from '../src/auth/auth.service';
import {ProblemDetailsFilter} from '../src/common/http-exception.filter';
import {MediaService} from '../src/media/media.service';
import {JobService} from '../src/operations/job.service';
import {CreateBucketCommand,DeleteBucketCommand,S3Client,HeadObjectCommand} from '@aws-sdk/client-s3';
import sharp from 'sharp';
jest.setTimeout(45000);
const suite=process.env.TEST_DATABASE_URL?describe:describe.skip;
suite('M9 release integration and synthetic load',()=>{
 let db:PrismaService,chat:ChatService,auth:AuthService,hash:string;
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL!;process.env.JWT_SECRET='test-only-secret-with-at-least-32-characters';db=new PrismaService({datasourceUrl:process.env.TEST_DATABASE_URL});await db.$connect();chat=new ChatService(db);auth=new AuthService(db);hash=await argon2.hash('strong-test-password');});
 afterAll(async()=>{await db?.$disconnect();});
 async function pair(){
  const users=await Promise.all(Array.from({length:2},()=>{const k=randomUUID();return db.user.create({data:{email:k+'@example.test',username:k,displayName:'M9 Fixture',passwordHash:hash,dateOfBirth:new Date('1990-01-01'),profile:{create:{interests:[]}}}});}));
  const [a,b]=users;await db.friendship.create({data:{senderId:a.id,receiverId:b.id,status:'ACCEPTED'}});return {a,b,id:(await chat.open(a.id,b.id)).id};
 }
 it('handles a bounded concurrent workload with no lost committed messages or sequence gaps',async()=>{
  const pairs=await Promise.all(Array.from({length:8},()=>pair())),latencies:number[]=[];
  const start=Date.now();
  await Promise.all(pairs.map(async({a,b,id})=>{
   for(let i=0;i<6;i++){const t=Date.now();await chat.send(i%2?a.id:b.id,id,'load-'+i,'synthetic');latencies.push(Date.now()-t);}
   const page=await chat.sync(a.id,id);expect(page.items.map(x=>x.sequence)).toEqual([1,2,3,4,5,6]);
  }));
  const p95=latencies.sort((a,b)=>a-b)[Math.ceil(latencies.length*.95)-1];
  console.info('M9 synthetic workload: '+JSON.stringify({threads:8,messages:48,durationMs:Date.now()-start,p95Ms:p95}));
  expect(latencies).toHaveLength(48);
 });
 it('validates and authenticates new HTTP mission, progression and admin endpoints',async()=>{
  const {a,b}=await pair();const app=await NestFactory.create(AppModule,{logger:false});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));app.useGlobalFilters(new ProblemDetailsFilter());await app.listen(0,'127.0.0.1');
  try{
   const url=await app.getUrl(),one=await auth.login(a.email,'strong-test-password'),two=await auth.login(b.email,'strong-test-password');
   const request=(path:string,token?:string,body?:unknown,method='GET')=>fetch(url+'/api/v1'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   expect((await request('/memories')).status).toBe(401);
   expect((await request('/admin/metrics',one.accessToken)).status).toBe(403);
   expect((await request('/activities',one.accessToken,{mode:'MISSION',title:'Coffee',invitees:[b.id],bogus:true},'POST')).status).toBe(400);
   const response=await request('/activities',one.accessToken,{mode:'MISSION',title:'Coffee',invitees:[b.id],scheduledAt:new Date(Date.now()+172800000).toISOString()},'POST');expect(response.status).toBe(201);
   const mission=await response.json();expect((await request('/activities/'+mission.id+'/respond',two.accessToken,{accept:true},'POST')).status).toBe(409);
   expect((await request('/activities/'+mission.id+'/respond',two.accessToken,{accept:true,revision:mission.revision},'POST')).status).toBe(201);
   expect((await request('/activities/'+mission.id+'/status',one.accessToken,{status:'COMPLETED'},'PATCH')).status).toBe(200);
   expect((await request('/memories/activities/'+mission.id,two.accessToken,{note:'Private'},'PUT')).status).toBe(200);
   expect((await (await request('/memories',one.accessToken)).json()).items).toEqual([]);
   expect((await (await request('/memories',two.accessToken)).json()).items).toHaveLength(1);
   expect((await request('/notifications/page',two.accessToken)).status).toBe(200);expect((await request('/notifications/read-all',two.accessToken,{},'POST')).status).toBe(201);
   expect((await fetch(url+'/ready')).status).toBe(200);
  }finally{await app.close();}
 });
 (process.env.TEST_S3_ENDPOINT?it:it.skip)('uses a real S3-compatible private bucket for sanitized upload, signed download and cleanup',async()=>{
  const env={...process.env},bucket='take-one-'+randomUUID(),endpoint=process.env.TEST_S3_ENDPOINT!;
  process.env.S3_BUCKET=bucket;process.env.S3_REGION='us-east-1';process.env.S3_ENDPOINT=endpoint;process.env.AWS_ACCESS_KEY_ID=process.env.TEST_S3_ACCESS_KEY!;process.env.AWS_SECRET_ACCESS_KEY=process.env.TEST_S3_SECRET_KEY!;
  const client=new S3Client({endpoint,region:'us-east-1',forcePathStyle:true});
  try{
   await client.send(new CreateBucketCommand({Bucket:bucket}));
   const {a,b,id}=await pair(),media=new MediaService(db,chat);
   const image=await sharp({create:{width:16,height:16,channels:3,background:'#334455'}}).png().toBuffer();
   const uploaded=await media.upload(a.id,{buffer:image,size:image.length},false);
   await expect(media.get(b.id,uploaded.id)).rejects.toThrow();
   const message=await chat.send(a.id,id,'real-s3','',uploaded.id);
   const signed=await media.get(b.id,uploaded.id),download=await fetch(signed.url);expect(download.status).toBe(200);expect(download.headers.get('content-type')).toContain('image/webp');
   const key=(await db.media.findUniqueOrThrow({where:{id:uploaded.id}})).key;
   await chat.remove(a.id,id,message.id);
   const worker=new JobService(db);for(let i=0;i<10&&(await db.job.findUniqueOrThrow({where:{dedupeKey:'media-delete:'+uploaded.id}})).state!=='DONE';i++)await worker.tick();
   expect((await db.job.findUniqueOrThrow({where:{dedupeKey:'media-delete:'+uploaded.id}})).state).toBe('DONE');
   await expect(client.send(new HeadObjectCommand({Bucket:bucket,Key:key}))).rejects.toThrow();
   await client.send(new DeleteBucketCommand({Bucket:bucket}));
  }finally{client.destroy();process.env=env;}
 });
});
