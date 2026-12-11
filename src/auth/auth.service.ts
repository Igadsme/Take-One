import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import * as argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { loadConfig } from '../config';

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
    if (await this.prisma.user.findFirst({ where: { OR: [{ email }, { username }] } })) throw new BadRequestException('Email or username is already in use');
    return this.prisma.user.create({ data: { email, username, displayName: input.displayName.trim(), dateOfBirth: new Date(`${input.dateOfBirth}T00:00:00.000Z`), passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }), profile: { create: { interests: [] } } }, select: { id: true, email: true, username: true, displayName: true, emailVerifiedAt: true } });
  }
  async login(email: string, password: string, deviceName?: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || user.status !== 'ACTIVE' || !(await argon2.verify(user.passwordHash, password))) throw new UnauthorizedException('Invalid credentials');
    const config = loadConfig(); const refreshToken = randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({ data: { userId: user.id, familyId: randomUUID(), refreshTokenHash: hashToken(refreshToken), deviceName, expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400000) } });
    return { accessToken: this.accessToken(user.id, session.id), refreshToken, sessionId: session.id };
  }
  async refresh(refreshToken: string, sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, include: { user: { select: { status: true } } } }); const now = new Date();
    if (!session || session.revokedAt || session.expiresAt <= now || session.user.status !== 'ACTIVE' || !sameHash(session.refreshTokenHash, hashToken(refreshToken))) {
      if (session) await this.prisma.session.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: now } });
      throw new UnauthorizedException('Invalid refresh session');
    }
    const next = randomBytes(48).toString('base64url');
    const rotated = await this.prisma.session.updateMany({ where: { id: session.id, revokedAt: null, expiresAt: { gt: now }, refreshTokenHash: session.refreshTokenHash }, data: { refreshTokenHash: hashToken(next) } });
    if (rotated.count !== 1) { await this.prisma.session.updateMany({ where: { familyId: session.familyId, revokedAt: null }, data: { revokedAt: now } }); throw new UnauthorizedException('Refresh token replay detected'); }
    return { accessToken: this.accessToken(session.userId, session.id), refreshToken: next, sessionId };
  }
  async verifyAccess(token: string): Promise<{ userId: string; sessionId: string }> {
    try {
      const config = loadConfig(); const claims = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE });
      if (typeof claims === 'string' || claims.typ !== 'access' || typeof claims.sub !== 'string' || typeof claims.sid !== 'string') throw new Error('Invalid claims');
      const session = await this.prisma.session.findUnique({ where: { id: claims.sid }, include: { user: { select: { status: true } } } });
      if (!session || session.userId !== claims.sub || session.revokedAt || session.expiresAt <= new Date() || session.user.status !== 'ACTIVE') throw new Error('Inactive session');
      return { userId: claims.sub, sessionId: claims.sid };
    } catch { throw new UnauthorizedException('Invalid authentication token'); }
  }
  accessToken(userId: string, sessionId: string) { const config = loadConfig(); return jwt.sign({ typ: 'access', sid: sessionId }, config.JWT_SECRET, { algorithm: 'HS256', subject: userId, issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS }); }
  async logout(userId: string, sessionId: string) { const result = await this.prisma.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } }); if (result.count !== 1) throw new UnauthorizedException('Session not found'); }
  async logoutAll(userId: string) { await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }); }
}
