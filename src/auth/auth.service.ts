import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import * as argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import { randomBytes, createHash } from 'node:crypto';

const secret = () => new TextEncoder().encode(process.env.JWT_SECRET || 'development-only-change-me');
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async register(input: { email: string; username: string; displayName: string; password: string; dateOfBirth: string }) {
    const dob = new Date(input.dateOfBirth);
    const age = new Date().getUTCFullYear() - dob.getUTCFullYear();
    if (!Number.isFinite(dob.getTime()) || age < 18) throw new BadRequestException('Users must be 18 or older');
    if (await this.prisma.user.findFirst({ where: { OR: [{ email: input.email.toLowerCase() }, { username: input.username }] } })) {
      throw new BadRequestException('Email or username is already in use');
    }
    const user = await this.prisma.user.create({ data: {
      email: input.email.toLowerCase(), username: input.username, displayName: input.displayName,
      dateOfBirth: dob, passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }),
      profile: { create: { interests: [] } }
    }, select: { id: true, email: true, username: true, displayName: true, emailVerifiedAt: true } });
    return user;
  }

  async login(email: string, password: string, deviceName?: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user || user.status !== 'ACTIVE' || !(await argon2.verify(user.passwordHash, password))) throw new UnauthorizedException('Invalid credentials');
    const refresh = randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({ data: { userId: user.id, refreshTokenHash: hashToken(refresh), deviceName, expiresAt: new Date(Date.now() + 30 * 86400000) } });
    return { accessToken: await this.accessToken(user.id), refreshToken: refresh, sessionId: session.id };
  }

  async refresh(refreshToken: string, sessionId: string) {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.refreshTokenHash !== hashToken(refreshToken)) {
      if (session) await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Invalid refresh session');
    }
    const next = randomBytes(48).toString('base64url');
    await this.prisma.session.update({ where: { id: session.id }, data: { refreshTokenHash: hashToken(next) } });
    return { accessToken: await this.accessToken(session.userId), refreshToken: next, sessionId };
  }

  async logout(sessionId: string) { await this.prisma.session.updateMany({ where: { id: sessionId }, data: { revokedAt: new Date() } }); }
  async accessToken(userId: string) { return new SignJWT({ sub: userId, typ: 'access' }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('15m').sign(secret()); }
  async verifyAccess(token: string) { const result = await jwtVerify(token, secret()); if (result.payload.typ !== 'access' || !result.payload.sub) throw new UnauthorizedException(); return result.payload.sub; }
}
