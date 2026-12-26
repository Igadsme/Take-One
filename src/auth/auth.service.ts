import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import * as argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { loadConfig } from '../config';
import { atomic } from '../common/policy';
import {permitIdentity} from './identity-throttle';
import {isEmail,isUUID} from 'class-validator';
// Valid non-account hash keeps unknown/disabled login password verification on the same expensive path.
const DUMMY_HASH='$argon2id$v=19$m=65536,t=3,p=4$ShL6QOG+2FS0qzljwjlJMg$JocmruIi3MukAfswGz+cSsuPFrsgzbc5jUewCPGtEsI';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const sameHash = (a: string, b: string) => { const left = Buffer.from(a); const right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); };

export function isAdult(dateOfBirth: string, now = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return false;
  const [year, month, day] = dateOfBirth.split('-').map(Number);
  const dob = new Date(Date.UTC(year, month - 1, day));
  if (dob.getUTCFullYear() !== year || dob.getUTCMonth() !== month - 1 || dob.getUTCDate() !== day) return false;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (dob > today) return false;
  return new Date(Date.UTC(year + 18, month - 1, day)) <= today && today.getUTCFullYear() - year <= 120;
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}
  async register(input: { email: string; username: string; displayName: string; password: string; dateOfBirth: string }) {
    if (!isAdult(input.dateOfBirth)) throw new BadRequestException('Users must be 18 or older');
    const email = input.email.trim().toLowerCase(); const username = input.username.trim().toLowerCase();
    if(!isEmail(email)||email.length>254||!/^[a-z0-9_]{3,32}$/.test(username)||!input.displayName.trim()||input.displayName.length>100||input.password.length<12||input.password.length>128)throw new BadRequestException('Invalid registration data');
    if (await this.prisma.user.findFirst({ where: { OR: [{ email }, { username }] } })) throw new BadRequestException('Email or username is already in use');
    try{return await this.prisma.user.create({ data: { email, username, displayName: input.displayName.trim(), dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00.000Z`), passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }), profile: { create: { interests: [] } } }, select: { id: true, email: true, username: true, displayName: true, emailVerifiedAt: true } });}catch(error){if((error as {code?:string}).code==='P2002')throw new BadRequestException('Email or username is already in use');throw error;}
  }
  async login(email: string, password: string, deviceName?: string) {
    const normalized=email.trim().toLowerCase();
    if(password.length>128||normalized.length>254||!await permitIdentity(this.prisma,'login',normalized,12,15*60000))throw new UnauthorizedException('Invalid credentials');
    const user=await this.prisma.user.findUnique({where:{email:normalized}});
    const valid=await argon2.verify(user?.status==='ACTIVE'?user.passwordHash:DUMMY_HASH,password).catch(()=>false);
    if(!user||user.status!=='ACTIVE'||!valid)throw new UnauthorizedException('Invalid credentials');
    const config=loadConfig(),refreshToken=randomBytes(48).toString('base64url');
    const session=await atomic(this.prisma,async tx=>{
      const current=await tx.user.findUnique({where:{id:user.id},select:{status:true,passwordHash:true}});
      if(!current||current.status!=='ACTIVE'||current.passwordHash!==user.passwordHash)throw new UnauthorizedException('Invalid credentials');
      return tx.session.create({data:{userId:user.id,familyId:randomUUID(),refreshTokenHash:hashToken(refreshToken),deviceName:deviceName?.slice(0,100),expiresAt:new Date(Date.now()+config.REFRESH_TOKEN_TTL_DAYS*86400000)}});
    });
    return {accessToken:this.accessToken(user.id,session.id),refreshToken,sessionId:session.id};
  }
  async reactivate(email:string,password:string){
    const normalized=email.trim().toLowerCase();
    if(password.length>128||normalized.length>254||!await permitIdentity(this.prisma,'reactivate',normalized,5,15*60000))throw new UnauthorizedException('Invalid credentials');
    const user=await this.prisma.user.findUnique({where:{email:normalized}});
    const valid=await argon2.verify(user?.status==='DEACTIVATED'?user.passwordHash:DUMMY_HASH,password).catch(()=>false);
    if(!user||user.status!=='DEACTIVATED'||!valid)throw new UnauthorizedException('Invalid credentials');
    const changed=await this.prisma.user.updateMany({where:{id:user.id,status:'DEACTIVATED',passwordHash:user.passwordHash},data:{status:'ACTIVE'}});
    if(!changed.count)throw new UnauthorizedException('Invalid credentials');
    return {reactivated:true};
  }

  async refresh(refreshToken: string, sessionId: string) {
    if(!isUUID(sessionId)||refreshToken.length>128||!refreshToken)throw new UnauthorizedException('Invalid refresh session');
    const digest = hashToken(refreshToken); const next = randomBytes(48).toString('base64url');
    const result=await atomic(this.prisma,async tx=>{
      const session=await tx.session.findUnique({where:{id:sessionId},include:{user:{select:{status:true}}}});
      const now=new Date();
      if(!session||session.revokedAt||session.expiresAt<=now||session.user.status!=='ACTIVE')return null;
      if(!sameHash(session.refreshTokenHash,digest)){
        const replay=await tx.refreshReplay.findUnique({where:{digest}});
        if(replay?.sessionId===session.id)await tx.session.updateMany({where:{familyId:session.familyId,revokedAt:null},data:{revokedAt:now}});
        return null;
      }
      await tx.refreshReplay.create({data:{digest,sessionId:session.id}});
      await tx.session.update({where:{id:session.id},data:{refreshTokenHash:hashToken(next)}});
      return {userId:session.userId,id:session.id};
    });
    if(!result)throw new UnauthorizedException('Invalid refresh session');
    return {accessToken:this.accessToken(result.userId,result.id),refreshToken:next,sessionId};
  }

  async verifyAccess(token: string): Promise<{ userId: string; sessionId: string }> {
    try {
      const config = loadConfig(); const claims = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE });
      if (typeof claims === 'string' || claims.typ !== 'access' || typeof claims.sub !== 'string' || typeof claims.sid !== 'string' || !isUUID(claims.sub) || !isUUID(claims.sid)) throw new Error('Invalid claims');
      const session = await this.prisma.session.findUnique({ where: { id: claims.sid }, include: { user: { select: { status: true } } } });
      if (!session || session.userId !== claims.sub || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') throw new Error('Inactive session');
      return { userId: claims.sub, sessionId: claims.sid };
    } catch { throw new UnauthorizedException('Invalid authentication token'); }
  }
  accessToken(userId: string, sessionId: string) { const config = loadConfig(); return jwt.sign({ typ: 'access', sid: sessionId }, config.JWT_SECRET, { algorithm: 'HS256', subject: userId, issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS }); }
  async logout(userId: string, sessionId: string) { if(!isUUID(sessionId))throw new UnauthorizedException('Session not found'); const result = await this.prisma.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } }); if (result.count !== 1) throw new UnauthorizedException('Session not found'); }
  async logoutAll(userId: string) { await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }); }
}
