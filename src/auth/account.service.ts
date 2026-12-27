import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { atomic } from '../common/policy';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { emailSettings,sealToken } from './email-outbox';
import {permitIdentity} from './identity-throttle';
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
@Injectable()
export class AccountService{
 constructor(private readonly db:PrismaService){}
 async request(email:string,purpose:'VERIFY'|'RESET'){
  const cfg=emailSettings();
  const normalized=email.trim().toLowerCase();
  // Same outward response for missing, suspended, already-verified, and rate-limited addresses.
  if(!await permitIdentity(this.db,'email-'+purpose,normalized,3,30*60000))return {accepted:true};
  await atomic(this.db,async tx=>{
   const user=await tx.user.findUnique({where:{email:normalized}});
   if(!user||user.status!=='ACTIVE'||(purpose==='VERIFY'&&user.emailVerifiedAt))return;
   const token=randomBytes(32).toString('base64url'),id=randomUUID();
   await tx.accountToken.updateMany({where:{userId:user.id,purpose,usedAt:null},data:{usedAt:new Date()}});
   await tx.accountToken.create({data:{id,userId:user.id,purpose,digest:digest(token),expiresAt:new Date(Date.now()+30*60000)}});
   await tx.job.create({data:{kind:'ACCOUNT_EMAIL',runAt:new Date(),dedupeKey:'account-email:'+id,payload:{tokenId:id,sealed:sealToken(token,id,cfg.key)}}});
  });
  return {accepted:true};
 }
 async consume(token:string,purpose:'VERIFY'|'RESET',password?:string){
  if(!token||token.length>128)throw new UnauthorizedException('Invalid or expired token');
  if(purpose==='RESET'&&(!password||password.length<12||password.length>128))throw new BadRequestException('Invalid password');
  const hash=digest(token);
  // Reject invalid tokens before paying the password-hashing cost.
  const initial=await this.db.accountToken.findUnique({where:{digest:hash},include:{user:{select:{status:true}}}});
  if(!initial||initial.user.status!=='ACTIVE'||initial.purpose!==purpose||initial.usedAt||initial.expiresAt<=new Date())throw new UnauthorizedException('Invalid or expired token');
  const passwordHash=purpose==='RESET'?await argon2.hash(password!,{type:argon2.argon2id}):undefined;
  return atomic(this.db,async tx=>{
   const row=await tx.accountToken.findUnique({where:{digest:hash},include:{user:{select:{status:true}}}});
   if(!row||row.user.status!=='ACTIVE'||row.purpose!==purpose||row.usedAt||row.expiresAt<=new Date())throw new UnauthorizedException('Invalid or expired token');
   const updated=await tx.accountToken.updateMany({where:{id:row.id,usedAt:null},data:{usedAt:new Date()}});
   if(updated.count!==1)throw new UnauthorizedException('Invalid or expired token');
   await tx.user.update({where:{id:row.userId},data:purpose==='VERIFY'?{emailVerifiedAt:new Date()}:{passwordHash}});
   if(purpose==='RESET'){await tx.session.updateMany({where:{userId:row.userId,revokedAt:null},data:{revokedAt:new Date()}});await tx.accountToken.updateMany({where:{userId:row.userId,purpose:'RESET',usedAt:null},data:{usedAt:new Date()}});}
   return {completed:true};
  });
 }
 sessions(userId:string){return this.db.session.findMany({where:{userId,revokedAt:null,expiresAt:{gt:new Date()}},select:{id:true,deviceName:true,createdAt:true,expiresAt:true},orderBy:{createdAt:'desc'}});}
 async change(userId:string,current:string,password:string){
  if(password.length<12||password.length>128||current.length>128)throw new BadRequestException('Invalid password');
  if(!await permitIdentity(this.db,'password-change',userId,5,15*60000))throw new UnauthorizedException('Invalid credentials');
  const user=await this.db.user.findUnique({where:{id:userId}});
  if(!user||user.status!=='ACTIVE'||!await argon2.verify(user.passwordHash,current))throw new UnauthorizedException('Invalid credentials');
  const hash=await argon2.hash(password,{type:argon2.argon2id});
  return atomic(this.db,async tx=>{const changed=await tx.user.updateMany({where:{id:userId,passwordHash:user.passwordHash,status:'ACTIVE'},data:{passwordHash:hash}});if(!changed.count)throw new UnauthorizedException();await tx.session.updateMany({where:{userId,revokedAt:null},data:{revokedAt:new Date()}});await tx.accountToken.updateMany({where:{userId,purpose:'RESET',usedAt:null},data:{usedAt:new Date()}});return {completed:true};});
 }
}
