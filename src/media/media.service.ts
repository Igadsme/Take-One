import {BadRequestException,Injectable,NotFoundException,ServiceUnavailableException} from '@nestjs/common';
import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {randomUUID} from 'node:crypto';
import {PrismaService} from '../prisma.service';
import {visible} from '../common/policy';
import {ChatService} from '../communication/chat.service';
export function imageType(b:Buffer):string|null{
 if(b.length>=8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return 'image/jpeg';
 if(b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')return 'image/webp';
 return null;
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
  if(!file||file.size<1||file.size>5*1024*1024)throw new BadRequestException('Image must be 1 byte–5 MB');
  const mime=imageType(file.buffer);if(!mime)throw new BadRequestException('Only PNG, JPEG or WebP images allowed');
  const {bucket,client}=this.options();const key='private/'+randomUUID();
  await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:file.buffer,ContentType:mime,ContentDisposition:'attachment'}));
  try{
   const record=await this.db.$transaction(async tx=>{
    const media=await tx.media.create({data:{ownerId,key,mime,size:file.size}});
    if(profile)await tx.userProfile.update({where:{userId:ownerId},data:{photoKey:key}});
    return {id:media.id,mime:media.mime,size:media.size};
   });return record;
  }catch(e){await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key})).catch(()=>undefined);throw e;}
 }
 async photo(viewer:string,username:string){
  const user=await this.db.user.findUnique({where:{username:username.toLowerCase()},include:{profile:true}});
  if(!user||!user.profile?.photoKey||!await visible(this.db,viewer,user))throw new NotFoundException('Photo unavailable');
  const media=await this.db.media.findUnique({where:{key:user.profile.photoKey}});
  if(!media)throw new NotFoundException();return this.signed(media.key);
 }
 async get(viewer:string,id:string){
  const media=await this.db.media.findUnique({where:{id},include:{message:true}});
  if(!media||media.message?.deletedAt)throw new NotFoundException();
  if(viewer!==media.ownerId){if(!media.message)throw new NotFoundException();await this.chat.access(this.db,viewer,media.message.conversationId);}
  return this.signed(media.key);
 }
 private async signed(key:string){const {bucket,client}=this.options();return {url:await getSignedUrl(client,new GetObjectCommand({Bucket:bucket,Key:key,ResponseContentDisposition:'attachment'}),{expiresIn:60}),expiresIn:60};}
}
