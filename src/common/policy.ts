import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, User, UserProfile } from '@prisma/client';
import { PrismaService } from '../prisma.service';
export type DB = Prisma.TransactionClient;
export type ProfileUser = User & { profile: UserProfile | null };
export async function atomic<T>(db: PrismaService, fn: (tx: DB) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { isolationLevel: 'Serializable' }); }
    catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'P2034' && attempt < 3) continue;
      if (code === 'P2002' || code === 'P2034') throw new ConflictException('Concurrent or duplicate operation; retry');
      throw e;
    }
  }
}
export const pairKey = (a: string,b: string) => [a,b].sort().join(':');
export async function allowed(db: DB, ids: string[]) {
  const distinct = [...new Set(ids)];
  if (await db.user.count({ where: { id: { in: distinct }, status: 'ACTIVE' } }) !== distinct.length ||
      await db.block.count({ where: { blockerId: { in: distinct }, blockedId: { in: distinct } } }))
    throw new ForbiddenException('Participants unavailable');
}
export async function friends(db: DB,a: string,b: string) {
  return !!await db.friendship.findFirst({ where: { status: 'ACCEPTED', OR: [{senderId:a,receiverId:b},{senderId:b,receiverId:a}] } });
}
export async function visible(db: DB,viewer: string,user: ProfileUser) {
  if (user.status !== 'ACTIVE') return false;
  if (viewer === user.id) return true;
  if (await db.block.count({where:{OR:[{blockerId:viewer,blockedId:user.id},{blockerId:user.id,blockedId:viewer}]}})) return false;
  if (!user.profile || user.profile.isIncognito || user.profile.visibility === 'private') return false;
  return user.profile.visibility === 'friends_and_discovery' || (user.profile.visibility === 'friends' && await friends(db,viewer,user.id));
}
export async function duoMember(db: DB, userId: string, duoId: string, active = true) {
  const duo = await db.duo.findUnique({where:{id:duoId},include:{members:true}});
  if (!duo || !duo.members.some(m=>m.userId===userId && m.acceptedAt) || (active && duo.status!=='ACTIVE')) throw new NotFoundException('Duo unavailable');
  if(active) await allowed(db,duo.members.map(m=>m.userId));
  return duo;
}
export async function invalidateDuos(tx: DB, ids: string[]) {
  if (!ids.length) return;
  await tx.duo.updateMany({where:{id:{in:ids}},data:{status:'DISSOLVED'}});
  await tx.user.updateMany({where:{activeDuoId:{in:ids}},data:{activeDuoId:null}});
  const pending = {OR:[{duoAId:{in:ids}},{duoBId:{in:ids}}]};
  await tx.matchProposal.updateMany({where:{...pending,status:{in:['PENDING','VOTING']}},data:{status:'INVALIDATED'}});
  await tx.match.updateMany({where:{endedAt:null,proposal:pending},data:{endedAt:new Date()}});
}
export async function notify(db: DB, userId: string, kind: string, payload: Prisma.InputJsonValue) {
  const row=await db.notification.create({data:{userId,kind,payload}});
  if(process.env.PUSH_WEBHOOK_URL) await db.job.create({data:{kind:'PUSH',runAt:new Date(),payload:{notificationId:row.id},dedupeKey:'push:'+row.id}});
  return row;
}
