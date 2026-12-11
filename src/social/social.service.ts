import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';

@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService) {}

  async currentUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
    if (!user || user.status !== 'ACTIVE') throw new NotFoundException('User not found');
    return this.publicProjection(user, true);
  }

  async updateProfile(userId: string, input: { displayName?: string; bio?: string; interests?: string[]; timezone?: string; radiusKm?: number; isIncognito?: boolean; visibility?: string }) {
    if (input.displayName !== undefined && input.displayName.trim().length < 1) throw new BadRequestException('Display name cannot be empty');
    if (input.radiusKm !== undefined && (input.radiusKm < 1 || input.radiusKm > 250)) throw new BadRequestException('Discovery radius is out of range');
    const user = await this.prisma.user.update({ where: { id: userId }, data: {
      ...(input.displayName === undefined ? {} : { displayName: input.displayName.trim() }),
      profile: { upsert: { create: { bio: input.bio, interests: input.interests || [], timezone: input.timezone || 'UTC', radiusKm: input.radiusKm || 25, isIncognito: input.isIncognito || false, visibility: input.visibility || 'friends_and_discovery' }, update: input } }
    }, include: { profile: true } });
    return this.publicProjection(user, true);
  }

  async profileByUsername(viewerId: string, username: string) {
    const user = await this.prisma.user.findUnique({ where: { username: username.trim().toLowerCase() }, include: { profile: true } });
    if (!user || user.status !== 'ACTIVE') throw new NotFoundException('Profile not found');
    if (user.profile?.isIncognito && user.id !== viewerId) throw new NotFoundException('Profile not found');
    return this.publicProjection(user, user.id === viewerId);
  }

  async searchUsers(viewerId: string, query: string) {
    const normalized = query.trim().toLowerCase();
    if (normalized.length < 2) throw new BadRequestException('Search query is too short');
    const users = await this.prisma.user.findMany({ where: { status: 'ACTIVE', id: { not: viewerId }, OR: [{ username: { contains: normalized, mode: 'insensitive' } }, { displayName: { contains: query.trim(), mode: 'insensitive' } }] }, include: { profile: true }, take: 20 });
    return users.filter((user: any) => !user.profile?.isIncognito).map((user: any) => this.publicProjection(user, false));
  }

  async sendFriendRequest(userId: string, targetId: string) {
    if (userId === targetId) throw new BadRequestException('Cannot friend yourself');
    const target = await this.prisma.user.findUnique({ where: { id: targetId } });
    if (!target || target.status !== 'ACTIVE') throw new NotFoundException('User not found');
    const existing = await this.prisma.friendship.findFirst({ where: { OR: [{ senderId: userId, receiverId: targetId }, { senderId: targetId, receiverId: userId }] } });
    if (existing) throw new BadRequestException('Friendship already exists or is pending');
    return this.prisma.friendship.create({ data: { senderId: userId, receiverId: targetId } });
  }

  async respondFriendRequest(userId: string, friendshipId: string, accept: boolean) {
    const request = await this.prisma.friendship.findUnique({ where: { id: friendshipId } });
    if (!request || request.receiverId !== userId || request.status !== 'PENDING') throw new ForbiddenException('Friend request cannot be changed');
    return this.prisma.friendship.update({ where: { id: friendshipId }, data: { status: accept ? 'ACCEPTED' : 'DECLINED' } });
  }

  async friends(userId: string) {
    const rows = await this.prisma.friendship.findMany({ where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] }, include: { sender: { include: { profile: true } }, receiver: { include: { profile: true } } } });
    return rows.map((row: any) => this.publicProjection(row.senderId === userId ? row.receiver : row.sender, false));
  }

  async createDuo(userId: string, inviteeId: string, name: string) {
    if (userId === inviteeId) throw new BadRequestException('A duo requires two distinct users');
    const friendship = await this.prisma.friendship.findFirst({ where: { status: 'ACCEPTED', OR: [{ senderId: userId, receiverId: inviteeId }, { senderId: inviteeId, receiverId: userId }] } });
    if (!friendship) throw new ForbiddenException('Duo members must be friends');
    const existing = await this.prisma.duo.findFirst({ where: { status: { in: ['PENDING', 'ACTIVE'] }, members: { every: { userId: { in: [userId, inviteeId] } } } } });
    if (existing) throw new BadRequestException('Duo already exists');
    return this.prisma.duo.create({ data: { name: name.trim(), status: 'PENDING', members: { create: [{ userId, acceptedAt: new Date() }, { userId: inviteeId }] } }, include: { members: true } });
  }

  async acceptDuo(userId: string, duoId: string) {
    return this.prisma.$transaction(async (tx: any) => {
      const duo = await tx.duo.findUnique({ where: { id: duoId }, include: { members: true } });
      if (!duo || duo.status !== 'PENDING') throw new NotFoundException('Duo invitation not found');
      const member = duo.members.find((item: any) => item.userId === userId);
      if (!member || member.acceptedAt) throw new ForbiddenException('Duo invitation cannot be accepted');
      const updated = await tx.duoMember.update({ where: { duoId_userId: { duoId, userId } }, data: { acceptedAt: new Date() } });
      await tx.duo.update({ where: { id: duoId }, data: { status: 'ACTIVE' } });
      return updated;
    });
  }

  async dissolveDuo(userId: string, duoId: string) {
    const duo = await this.prisma.duo.findUnique({ where: { id: duoId }, include: { members: true } });
    if (!duo || !duo.members.some((member: any) => member.userId === userId && member.acceptedAt)) throw new ForbiddenException('Duo access denied');
    return this.prisma.duo.update({ where: { id: duoId }, data: { status: 'DISSOLVED' } });
  }

  private publicProjection(user: any, self: boolean) {
    return { id: user.id, username: user.username, displayName: user.displayName, ...(self ? { email: user.email, dateOfBirth: user.dateOfBirth, status: user.status } : {}), profile: user.profile ? { bio: user.profile.bio, interests: user.profile.interests, timezone: user.profile.timezone, radiusKm: user.profile.radiusKm, isIncognito: self ? user.profile.isIncognito : undefined, visibility: self ? user.profile.visibility : undefined } : null };
  }
}
