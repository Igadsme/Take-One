import {BadRequestException,ForbiddenException,Injectable,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {PrismaService} from '../prisma.service';
import {atomic,DB,visible} from '../common/policy';
import {ChatService} from '../communication/chat.service';
export function imageType(b:Buffer):string|null{
 if(b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'image/webp';
 return null;
}
export async function sanitizeImage(file:{buffer:Buffer;size:number}|undefined){
 if(!file||!Buffer.isBuffer(file.buffer)||file.size!==file.buffer.length||file.size<1||file.size>5*1024*1024)throw new BadRequestException('Image must be 1 byte–5 MB');
 if(!imageType(file.buffer))throw new BadRequestException('Only PNG, JPEG or WebP images allowed');
 try{
  const image=sharp(file.buffer,{limitInputPixels:16000000,failOn:'error'});
  const meta=await image.metadata();
  if(!meta.width||!meta.height||meta.width*meta.height>16000000||(meta.pages??1)>1||!['png','jpeg','webp'].includes(meta.format??''))throw new Error('Invalid image');
  // Decode and re-encode; strips EXIF/GPS and arbitrary trailing bytes, does not preserve metadata.
  const output=await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();
  if(output.length>5*1024*1024)throw new Error('Output too large');
  return output;
 }catch{throw new BadRequestException('Invalid or unsupported image');}
}
/** Unlink stored media and enqueue deletion in the same DB transaction. */
export async function deleteMedia(tx:DB,id:string){
 const media=await tx.media.findUnique({where:{id}});if(!media)return;
 await tx.userProfile.updateMany({where:{photoKey:media.key},data:{photoKey:null}});
 await tx.message.updateMany({where:{mediaId:id},data:{mediaId:null}});
 await tx.job.upsert({where:{dedupeKey:'media-delete:'+id},create:{kind:'DELETE_MEDIA',runAt:new Date(),payload:{key:media.key},dedupeKey:'media-delete:'+id},update:{}});
 await tx.media.delete({where:{id}});
}
@Injectable()
export class MediaService{
 constructor(private readonly db:PrismaService,private readonly chat:ChatService){}
 private options(){
  const bucket=process.env.S3_BUCKET;
  if(!bucket||!process.env.S3_REGION)throw new ServiceUnavailableException('Media storage not configured');
  const client=new S3Client({region:process.env.S3_REGION,endpoint:process.env.S3_ENDPOINT,forcePathStyle:!!process.env.S3_ENDPOINT});return {bucket,client};
 }
 async upload(ownerId:string,file:{buffer:Buffer;size:number}|undefined,profile:boolean){
  const buffer=await sanitizeImage(file),mime='image/webp';
  const {bucket,client}=this.options();const key='private/'+randomUUID();
  try{
  await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:buffer,ContentType:mime,ContentDisposition:'attachment',CacheControl:'private, no-store'}),{abortSignal:AbortSignal.timeout(20000)});
  try{
   const record=await atomic(this.db,async tx=>{
    const owner=await tx.user.findFirst({where:{id:ownerId,status:'ACTIVE'},select:{profile:true}});
    if(!owner)throw new NotFoundException('Profile unavailable');
    const media=await tx.media.create({data:{ownerId,key,mime,size:buffer.length,purpose:profile?'PROFILE':'CHAT'}});
    if(profile){
     const oldKey=owner.profile?.photoKey;
     if(oldKey){const old=await tx.media.findUnique({where:{key:oldKey}});if(old&&old.ownerId===ownerId&&old.purpose==='PROFILE')await deleteMedia(tx,old.id);}
     await tx.userProfile.update({where:{userId:ownerId},data:{photoKey:key}});
    }
    return {id:media.id,mime:media.mime,size:media.size};
   });return record;
  }catch(e){
   // Persist a cleanup job if compensation is impossible in the object store.
   try{await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}),{abortSignal:AbortSignal.timeout(10000)});}catch{await this.db.job.upsert({where:{dedupeKey:'orphan:'+key},create:{kind:'DELETE_MEDIA',runAt:new Date(),payload:{key},dedupeKey:'orphan:'+key},update:{}});}
   throw e;
  }
  }finally{client.destroy();}
 }
 async removePhoto(ownerId:string){
  return atomic(this.db,async tx=>{
   const profile=await tx.userProfile.findUnique({where:{userId:ownerId}});
   if(profile?.photoKey){const media=await tx.media.findUnique({where:{key:profile.photoKey}});if(media?.ownerId===ownerId&&media.purpose==='PROFILE')await deleteMedia(tx,media.id);else await tx.userProfile.update({where:{userId:ownerId},data:{photoKey:null}});}
   return {removed:true};
  });
 }
 async photo(viewer:string,username:string){
  const user=await this.db.user.findUnique({where:{username:username.trim().toLowerCase()},include:{profile:true}});
  if(!user||!user.profile?.photoKey||!await visible(this.db,viewer,user))throw new NotFoundException('Photo unavailable');
  const media=await this.db.media.findUnique({where:{key:user.profile.photoKey}});
  if(!media||media.ownerId!==user.id||media.purpose!=='PROFILE')throw new NotFoundException();return this.signed(media.key);
 }
 async get(viewer:string,id:string){
  const media=await this.db.media.findUnique({where:{id},include:{message:true,owner:{include:{profile:true}}}});
  if(!media||media.message?.deletedAt)throw new NotFoundException();
  if(media.purpose==='PROFILE'){
    if(media.owner.profile?.photoKey!==media.key||!await visible(this.db,viewer,media.owner))throw new NotFoundException();
  }else if(viewer!==media.ownerId){
    if(!media.message)throw new NotFoundException();await this.chat.access(this.db,viewer,media.message.conversationId);
  }
  return this.signed(media.key);
 }
 async review(adminId:string,reportId:string){
  const key=await atomic(this.db,async tx=>{
   if(!await tx.user.findFirst({where:{id:adminId,status:'ACTIVE',role:'ADMIN'},select:{id:true}}))throw new ForbiddenException();
   const report=await tx.report.findUnique({where:{id:reportId}});
   if(!report||report.status!=='OPEN'||!report.subjectId)throw new NotFoundException();
   const media=report.subjectKind==='MEDIA'?await tx.media.findFirst({where:{id:report.subjectId,ownerId:report.targetId}}):report.subjectKind==='MESSAGE'?await tx.media.findFirst({where:{ownerId:report.targetId,message:{is:{id:report.subjectId}}}}):null;
   if(!media)throw new NotFoundException();
   await tx.auditEvent.create({data:{actorId:adminId,targetId:report.targetId,action:'REVIEW_REPORTED_MEDIA'}});
   return media.key;
  });
  return this.signed(key);
 }
 private async signed(key:string){const {bucket,client}=this.options();try{return {url:await getSignedUrl(client,new GetObjectCommand({Bucket:bucket,Key:key,ResponseContentDisposition:'attachment'}),{expiresIn:60}),expiresIn:60};}finally{client.destroy();}}
}
