import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, User, UserProfile } from '@prisma/client';
import { CLEAR_AVAILABILITY } from '../social/duo-location';
import { PrismaService } from '../prisma.service';
export type DB = Prisma.TransactionClient;
export type ProfileUser = User & { profile: UserProfile | null };
export async function atomic<T>(db: PrismaService, fn: (tx: DB) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { isolationLevel: 'Serializable' }); }
    catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'P2034' && attempt < 6) {
        // Serializable conflicts can affect independent rows through predicate locks.
        // Bounded jitter avoids immediate retry storms; non-retryable constraints still fail closed.
        await new Promise<void>(resolve=>setTimeout(resolve,Math.min(160,5*2**attempt)+Math.floor(Math.random()*20)));
        continue;
      }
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
  if(active) {
    await allowed(db,duo.members.map(m=>m.userId));
    if(duo.members.length!==2||!duo.members.every(m=>m.acceptedAt)||!await friends(db,duo.members[0].userId,duo.members[1].userId))throw new NotFoundException('Duo unavailable');
  }
  return duo;
}
export type DuoEndReason='DECLINED'|'CANCELLED'|'EXPIRED'|'DISSOLVED'|'UNAVAILABLE';
export async function invalidatePendingDuos(tx: DB, ids: string[]) {
  if (!ids.length) return;
  await tx.activity.updateMany({where:{mode:'EMERGENCY_TWO_MAN',status:'PENDING',OR:[{sourceDuoId:{in:ids}},{targetDuoId:{in:ids}}]},data:{status:'CANCELLED'}});
  await tx.matchProposal.updateMany({where:{OR:[{duoAId:{in:ids}},{duoBId:{in:ids}}],status:{in:['PENDING','VOTING']}},data:{status:'INVALIDATED',finalizedAt:new Date()}});
}
export async function invalidateDuos(tx: DB, ids: string[], reason:DuoEndReason='UNAVAILABLE') {
  if (!ids.length) return;
  const now=new Date();
  await tx.duo.updateMany({where:{id:{in:ids},status:{in:['PENDING','ACTIVE']}},data:{status:'DISSOLVED',endedAt:now,endReason:reason,availableFrom:null,availableUntil:null,regionCode:null}});
  await tx.user.updateMany({where:{activeDuoId:{in:ids}},data:{activeDuoId:null}});
  await tx.duoMember.updateMany({where:{duoId:{in:ids}},data:CLEAR_AVAILABILITY});
  await invalidatePendingDuos(tx,ids);
  await tx.activity.updateMany({where:{mode:'EMERGENCY_TWO_MAN',status:'ACTIVE',OR:[{sourceDuoId:{in:ids}},{targetDuoId:{in:ids}}]},data:{status:'CANCELLED'}});
  await tx.match.updateMany({where:{endedAt:null,proposal:{OR:[{duoAId:{in:ids}},{duoBId:{in:ids}}]}},data:{endedAt:now}});
}
export async function notify(db: DB, userId: string, kind: string, payload: Prisma.InputJsonValue, dedupeKey?:string) {
  const row=dedupeKey?await db.notification.upsert({where:{dedupeKey},create:{userId,kind,payload,dedupeKey},update:{}}):await db.notification.create({data:{userId,kind,payload}});
  if(process.env.PUSH_WEBHOOK_URL) await db.job.upsert({where:{dedupeKey:'push:'+row.id},create:{kind:'PUSH',runAt:new Date(),payload:{notificationId:row.id},dedupeKey:'push:'+row.id},update:{}});
  return row;
}
