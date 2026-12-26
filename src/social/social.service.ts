import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, duoMember, friends, invalidateDuos, notify, pairKey, ProfileUser, visible } from '../common/policy';

type ProfileInput = { displayName?: string; bio?: string; interests?: string[]; timezone?: string; radiusKm?: number; isIncognito?: boolean; visibility?: string };
@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService) {}
  async currentUser(userId: string) {
    const user = await this.prisma.user.findUnique({where:{id:userId},include:{profile:true}});
    if (!user || user.status !== 'ACTIVE') throw new NotFoundException('User not found');
    return this.projection(user,true);
  }
  async updateProfile(userId: string, input: ProfileInput) {
    if(Object.values(input).some(x=>x===null))throw new BadRequestException('Profile fields cannot be null');
    const {displayName,...profile} = input;
    if (displayName !== undefined && !displayName.trim()) throw new BadRequestException('Display name cannot be empty');
    if (profile.visibility !== undefined && !['friends_and_discovery','friends','private'].includes(profile.visibility)) throw new BadRequestException('Invalid visibility');
    if (profile.radiusKm !== undefined && (profile.radiusKm<1 || profile.radiusKm>250)) throw new BadRequestException('Discovery radius is out of range');
    if (profile.timezone !== undefined) try { new Intl.DateTimeFormat('en',{timeZone:profile.timezone}); } catch { throw new BadRequestException('Invalid timezone'); }
    if(profile.interests && (profile.interests.length>20 || profile.interests.some(x=>x.length>60))) throw new BadRequestException('Too many interests');
    const user = await this.prisma.user.update({where:{id:userId},data:{
      ...(displayName===undefined?{}:{displayName:displayName.trim()}),
      profile:{upsert:{create:{...profile,interests:profile.interests??[]},update:profile}}
    },include:{profile:true}});
    return this.projection(user,true);
  }
  async profileByUsername(viewerId:string,username:string) {
    const user = await this.prisma.user.findUnique({where:{username:username.trim().toLowerCase()},include:{profile:true}});
    if(!user || !await visible(this.prisma,viewerId,user)) throw new NotFoundException('Profile not found');
    return this.projection(user,user.id===viewerId);
  }
  async searchUsers(viewerId:string,query:string) {
    if(query.trim().length<2 || query.length>100) throw new BadRequestException('Invalid search query');
    const rows = await this.prisma.user.findMany({where:{status:'ACTIVE',id:{not:viewerId},OR:[{username:{contains:query.trim(),mode:'insensitive'}},{displayName:{contains:query.trim(),mode:'insensitive'}}]},include:{profile:true},orderBy:{id:'asc'},take:100});
    const result=[];
    for(const user of rows) if(await visible(this.prisma,viewerId,user)) result.push(this.projection(user,false));
    return result.slice(0,20);
  }
  async sendFriendRequest(userId:string,targetId:string) {
    if(userId===targetId) throw new BadRequestException('Cannot friend yourself');
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId,targetId]);
      const target=await tx.user.findUnique({where:{id:targetId},include:{profile:true}});
      if(!target||!await visible(tx,userId,target))throw new NotFoundException('Profile not found');
      const existing=await tx.friendship.findFirst({where:{OR:[{senderId:userId,receiverId:targetId},{senderId:targetId,receiverId:userId}]}});
      if(existing) throw new BadRequestException('Friendship already exists or is pending');
      const row=await tx.friendship.create({data:{senderId:userId,receiverId:targetId}});
      await notify(tx,targetId,'FRIEND_REQUEST',{id:row.id});
      return row;
    });
  }
  async respondFriendRequest(userId:string,id:string,accept:boolean) {
    return atomic(this.prisma,async tx=>{
      const row=await tx.friendship.findUnique({where:{id}});
      if(!row || row.receiverId!==userId || row.status!=='PENDING') throw new ForbiddenException('Friend request cannot be changed');
      await allowed(tx,[row.senderId,row.receiverId]);
      if(!accept){await tx.friendship.delete({where:{id}});return {id,status:'DECLINED'};}
      return tx.friendship.update({where:{id},data:{status:'ACCEPTED'}});
    });
  }
  async listRequests(userId:string) {
    return this.prisma.friendship.findMany({where:{status:'PENDING',OR:[{senderId:userId},{receiverId:userId}]},orderBy:{createdAt:'desc'},take:100});
  }
  async removeFriend(userId:string,id:string) {
    return atomic(this.prisma,async tx=>{
      const row=await tx.friendship.findUnique({where:{id}});
      if(!row || (row.status==='PENDING'?row.senderId!==userId:![row.senderId,row.receiverId].includes(userId))) throw new NotFoundException('Friendship not found');
      await tx.friendship.delete({where:{id}});
      const duos=await tx.duo.findMany({where:{members:{some:{userId:row.senderId}},AND:{members:{some:{userId:row.receiverId}}}},select:{id:true}});
      await invalidateDuos(tx,duos.map(d=>d.id)); return {removed:true};
    });
  }
  async friends(userId:string) {
    const rows=await this.prisma.friendship.findMany({where:{status:'ACCEPTED',OR:[{senderId:userId},{receiverId:userId}]},include:{sender:{include:{profile:true}},receiver:{include:{profile:true}}},take:100});
    const result=[];
    for(const row of rows){const other=row.senderId===userId?row.receiver:row.sender;if(await visible(this.prisma,userId,other)) result.push(this.projection(other,false));}
    return result;
  }
  async createDuo(userId:string,inviteeId:string,name:string) {
    if(userId===inviteeId || !name.trim()) throw new BadRequestException('Invalid duo');
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId,inviteeId]);
      if(!await friends(tx,userId,inviteeId)) throw new ForbiddenException('Duo members must be friends');
      const key=pairKey(userId,inviteeId);
      const existing=await tx.duo.findFirst({where:{pairKey:key,status:{in:['PENDING','ACTIVE']}}});
      if(existing) {if(existing.status==='PENDING' && existing.inviteExpiresAt && existing.inviteExpiresAt<=new Date()) await invalidateDuos(tx,[existing.id]); else throw new BadRequestException('Duo already exists');}
      const duo=await tx.duo.create({data:{name:name.trim(),pairKey:key,inviteExpiresAt:new Date(Date.now()+7*86400000),members:{create:[{userId,acceptedAt:new Date()},{userId:inviteeId}]}},include:{members:true}});
      await notify(tx,inviteeId,'DUO_INVITATION',{id:duo.id}); return duo;
    });
  }
  async acceptDuo(userId:string,id:string) {
    return atomic(this.prisma,async tx=>{
      const duo=await tx.duo.findUnique({where:{id},include:{members:true}});
      if(!duo || duo.status!=='PENDING' || duo.members.length!==2 || !duo.inviteExpiresAt || duo.inviteExpiresAt<=new Date()) throw new NotFoundException('Duo invitation not found');
      const member=duo.members.find(m=>m.userId===userId);
      if(!member || member.acceptedAt || duo.members.filter(m=>m.acceptedAt).length!==1) throw new ForbiddenException('Duo invitation cannot be accepted');
      const ids=duo.members.map(m=>m.userId); await allowed(tx,ids);
      if(!await friends(tx,ids[0],ids[1])) throw new ForbiddenException('Duo members must be friends');
      await tx.duoMember.update({where:{duoId_userId:{duoId:id,userId}},data:{acceptedAt:new Date()}});
      return tx.duo.update({where:{id},data:{status:'ACTIVE'},include:{members:true}});
    });
  }
  async dissolveDuo(userId:string,id:string) {
    return atomic(this.prisma,async tx=>{
      const duo=await tx.duo.findUnique({where:{id},include:{members:true}});
      if(!duo || !duo.members.some(m=>m.userId===userId) || (duo.status==='ACTIVE'&&!duo.members.some(m=>m.userId===userId&&m.acceptedAt))) throw new NotFoundException('Duo unavailable');
      await invalidateDuos(tx,[id]);return {id,status:'DISSOLVED'};
    });
  }
  async listDuos(userId:string) {return this.prisma.duo.findMany({where:{members:{some:{userId}}},include:{members:true},orderBy:{createdAt:'desc'},take:100});}
  async selectDuo(userId:string,id:string) {return atomic(this.prisma,async tx=>{await duoMember(tx,userId,id);await tx.user.update({where:{id:userId},data:{activeDuoId:id}});return {activeDuoId:id};});}
  async availability(userId:string,id:string,from:Date|null,until:Date|null,regionCode?:string) {
    if((from===null)!==(until===null) || (from && until && (from>=until || until<=new Date() || until.getTime()-from.getTime()>7*86400000))) throw new BadRequestException('Invalid availability');
    // Each member must consent to the shared availability through individual confirmation; only the actor's selection is changed below.
    return atomic(this.prisma,async tx=>{await duoMember(tx,userId,id);await tx.duoMember.update({where:{duoId_userId:{duoId:id,userId}},data:{availableFrom:from,availableUntil:until,regionCode:regionCode??null}});return {updated:true};});
  }
  async updateDuo(userId:string,id:string,name:string,description?:string,interests?:string[]) {
    if(!name.trim()) throw new BadRequestException('Invalid name');
    return atomic(this.prisma,async tx=>{await duoMember(tx,userId,id);return tx.duo.update({where:{id},data:{name:name.trim(),description,interests}});});
  }
  private projection(user:ProfileUser,self:boolean) {
    const p=user.profile;
    return {id:user.id,username:user.username,displayName:user.displayName,...(self?{email:user.email,dateOfBirth:user.dateOfBirth,status:user.status,activeDuoId:user.activeDuoId}:{}),profile:p?{bio:p.bio,interests:p.interests,...(self?{timezone:p.timezone,radiusKm:p.radiusKm,isIncognito:p.isIncognito,visibility:p.visibility}: {})}:null};
  }
}
