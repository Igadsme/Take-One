import { BadRequestException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { atomic } from '../common/policy';
import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
@Injectable()
export class AccountService{
 constructor(private readonly db:PrismaService){}
 async request(email:string,purpose:'VERIFY'|'RESET'){
  const url=process.env.EMAIL_WEBHOOK_URL,key=process.env.EMAIL_WEBHOOK_TOKEN;
  if(!url||!key||!url.startsWith('https://'))throw new ServiceUnavailableException('Email delivery not configured');
  const user=await this.db.user.findUnique({where:{email:email.trim().toLowerCase()}});
  if(!user||user.status!=='ACTIVE'||(purpose==='VERIFY'&&user.emailVerifiedAt))return {accepted:true};
  const token=randomBytes(32).toString('base64url');
  const row=await atomic(this.db,async tx=>{
   await tx.accountToken.updateMany({where:{userId:user.id,purpose,usedAt:null},data:{usedAt:new Date()}});
   return tx.accountToken.create({data:{userId:user.id,purpose,digest:digest(token),expiresAt:new Date(Date.now()+30*60000)}});
  });
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({email:user.email,purpose,token,expiresAt:row.expiresAt}),signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw new Error('Email rejected');
  }catch{await this.db.accountToken.updateMany({where:{id:row.id,usedAt:null},data:{usedAt:new Date()}});/* Do not disclose account existence or expose the token. */}
  return {accepted:true};
 }
 async consume(token:string,purpose:'VERIFY'|'RESET',password?:string){
  if(purpose==='RESET'&&(!password||password.length<12||password.length>128))throw new BadRequestException('Invalid password');
  const passwordHash=purpose==='RESET'?await argon2.hash(password!,{type:argon2.argon2id}):undefined;
  return atomic(this.db,async tx=>{
   const row=await tx.accountToken.findUnique({where:{digest:digest(token)},include:{user:true}});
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
  const user=await this.db.user.findUnique({where:{id:userId}});
  if(!user||!await argon2.verify(user.passwordHash,current))throw new UnauthorizedException('Invalid credentials');
  const hash=await argon2.hash(password,{type:argon2.argon2id});
  return atomic(this.db,async tx=>{const changed=await tx.user.updateMany({where:{id:userId,passwordHash:user.passwordHash,status:'ACTIVE'},data:{passwordHash:hash}});if(!changed.count)throw new UnauthorizedException();await tx.session.updateMany({where:{userId,revokedAt:null},data:{revokedAt:new Date()}});return {completed:true};});
 }
}
