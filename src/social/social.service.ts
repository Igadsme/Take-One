import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { permitIdentity } from '../auth/identity-throttle';
import { allowed, atomic, DB, DuoEndReason, duoMember, friends, invalidateDuos, invalidatePendingDuos, notify, pairKey, ProfileUser, visible } from '../common/policy';

import { Prisma } from '@prisma/client';
import { availabilityInput, CLEAR_AVAILABILITY, compatibleLocations } from './duo-location';
const duoInclude={members:{include:{user:{select:{status:true,activeDuoId:true,emailVerifiedAt:true,profile:{select:{visibility:true,isIncognito:true,radiusKm:true}}}}}}} as const;
type DuoView=Prisma.DuoGetPayload<{include:typeof duoInclude}>;
type ProfileInput = { displayName?: string; bio?: string; interests?: string[]; timezone?: string; radiusKm?: number; isIncognito?: boolean; visibility?: string };
@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService) {}
  private async limitLocationChange(userId:string){
    if(!await permitIdentity(this.prisma,'duo-location-change',userId,20,3600000))throw new HttpException('Location changes temporarily limited',HttpStatus.TOO_MANY_REQUESTS);
  }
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
    if(profile.radiusKm!==undefined&&profile.visibility!=='private'&&profile.visibility!=='friends'&&profile.isIncognito!==true)await this.limitLocationChange(userId);
    return atomic(this.prisma,async tx=>{
    await allowed(tx,[userId]);
    const user = await tx.user.update({where:{id:userId},data:{
      ...(displayName===undefined?{}:{displayName:displayName.trim()}),
      profile:{upsert:{create:{...profile,interests:profile.interests??[]},update:profile}}
    },include:{profile:true}});
    if(user.activeDuoId && (profile.radiusKm!==undefined||profile.visibility!==undefined||profile.isIncognito!==undefined)){
      await invalidatePendingDuos(tx,[user.activeDuoId]);
      if(user.profile?.isIncognito||user.profile?.visibility!=='friends_and_discovery')await tx.duoMember.updateMany({where:{userId},data:CLEAR_AVAILABILITY});
    }
    return this.projection(user,true);
    });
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
  private async getDuo(tx:DB,userId:string,id:string) {
    const duo=await tx.duo.findUnique({where:{id},include:duoInclude});
    if(!duo||!duo.members.some(m=>m.userId===userId))throw new NotFoundException('Duo unavailable');
    return duo;
  }
  private expired(duo:DuoView,now:Date){return duo.status==='PENDING'&&(!duo.inviteExpiresAt||duo.inviteExpiresAt<=now);}
  private async view(tx:DB,duo:DuoView,userId:string) {
    const now=new Date(),expired=this.expired(duo,now),live=!expired&&duo.status!=='DISSOLVED';
    const own=duo.members.find(m=>m.userId===userId)!;
    const window=(m:typeof own)=>live&&duo.status==='ACTIVE'&&m.user.status==='ACTIVE'&&m.user.activeDuoId===duo.id&&!!m.availableFrom&&!!m.availableUntil&&m.availableUntil>now;
    // Expose only one's own region/cell/window, plus non-location partner consent state.
    const members=duo.members.map(m=>({userId:m.userId,acceptedAt:m.acceptedAt,
      ...(m.userId===userId?{availableFrom:window(m)?m.availableFrom:null,availableUntil:window(m)?m.availableUntil:null,regionCode:window(m)?m.regionCode:null,cellLat:window(m)?m.cellLat:null,cellLng:window(m)?m.cellLng:null}:{}),
      availabilityConfirmed:!!window(m)}));
    const pairReady=live&&duo.status==='ACTIVE'&&duo.members.length===2&&duo.members.every(m=>window(m)&&m.acceptedAt&&m.user.emailVerifiedAt&&m.user.profile?.visibility==='friends_and_discovery'&&!m.user.profile.isIncognito)&&
      Math.max(...duo.members.map(m=>+m.availableFrom!))<Math.min(...duo.members.map(m=>+m.availableUntil!))&&
      compatibleLocations(duo.members.map(m=>({...m,radiusKm:m.user.profile!.radiusKm})))&&await friends(tx,duo.members[0].userId,duo.members[1].userId)&&
      !await tx.block.count({where:{blockerId:{in:duo.members.map(m=>m.userId)},blockedId:{in:duo.members.map(m=>m.userId)}}});
    return {id:duo.id,name:duo.name,description:duo.description,interests:duo.interests,status:expired?'DISSOLVED':duo.status,createdAt:duo.createdAt,updatedAt:duo.updatedAt,inviteExpiresAt:duo.inviteExpiresAt,endedAt:expired?duo.inviteExpiresAt:duo.endedAt,endReason:expired?'EXPIRED':duo.endReason,selected:live&&own.user.activeDuoId===duo.id,availabilityReady:!!pairReady,members};
  }
  async createDuo(userId:string,inviteeId:string,name:string) {
    if(userId===inviteeId || !name.trim() || name.trim().length>80) throw new BadRequestException('Invalid duo');
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId,inviteeId]);
      if(!await friends(tx,userId,inviteeId)) throw new ForbiddenException('Duo members must be friends');
      const key=pairKey(userId,inviteeId);
      const existing=await tx.duo.findFirst({where:{pairKey:key,status:{in:['PENDING','ACTIVE']}}});
      if(existing) {if(existing.status==='PENDING' && existing.inviteExpiresAt && existing.inviteExpiresAt<=new Date()) await invalidateDuos(tx,[existing.id],'EXPIRED'); else throw new ConflictException('Duo already exists');}
      const now=new Date();
      const duo=await tx.duo.create({data:{name:name.trim(),pairKey:key,inviteExpiresAt:new Date(+now+7*86400000),members:{create:[{userId,acceptedAt:now},{userId:inviteeId}]}},include:duoInclude});
      await notify(tx,inviteeId,'DUO_INVITATION',{id:duo.id}); return this.view(tx,duo,userId);
    });
  }
  async acceptDuo(userId:string,id:string) {
    return atomic(this.prisma,async tx=>{
      const duo=await this.getDuo(tx,userId,id);
      if(duo.status!=='PENDING'||duo.members.length!==2||this.expired(duo,new Date())) throw new ConflictException('Duo invitation is closed');
      const member=duo.members.find(m=>m.userId===userId)!;
      if(member.acceptedAt||duo.members.filter(m=>m.acceptedAt).length!==1) throw new ForbiddenException('Only the invited member can accept');
      const ids=duo.members.map(m=>m.userId); await allowed(tx,ids);
      if(!await friends(tx,ids[0],ids[1])) throw new ForbiddenException('Duo members must be friends');
      await tx.duoMember.update({where:{duoId_userId:{duoId:id,userId}},data:{acceptedAt:new Date()}});
      const updated=await tx.duo.update({where:{id},data:{status:'ACTIVE'},include:duoInclude});
      await notify(tx,ids.find(x=>x!==userId)!,'DUO_ACCEPTED',{id});
      return this.view(tx,updated,userId);
    });
  }
  async closeDuo(userId:string,id:string,action:'DECLINED'|'CANCELLED'|'DISSOLVED') {
    return atomic(this.prisma,async tx=>{
      const duo=await this.getDuo(tx,userId,id), own=duo.members.find(m=>m.userId===userId)!;
      if(duo.status==='DISSOLVED'||this.expired(duo,new Date()))throw new ConflictException('Duo invitation or membership is closed');
      if(action==='DECLINED'&&(duo.status!=='PENDING'||own.acceptedAt))throw new ForbiddenException('Only the invited member can decline');
      if(action==='CANCELLED'&&(duo.status!=='PENDING'||!own.acceptedAt))throw new ForbiddenException('Only the inviting member can cancel');
      // Preserve the legacy dissolve endpoint for pending members, but record their actual action.
      const reason:DuoEndReason=action==='DISSOLVED'&&duo.status==='PENDING'?(own.acceptedAt?'CANCELLED':'DECLINED'):action;
      await invalidateDuos(tx,[id],reason);
      const other=duo.members.find(m=>m.userId!==userId);
      if(other?.user.status==='ACTIVE')await notify(tx,other.userId,'DUO_CLOSED',{id,reason});
      return {id,status:'DISSOLVED',endReason:reason};
    });
  }
  async dissolveDuo(userId:string,id:string){return this.closeDuo(userId,id,'DISSOLVED');}
  async detailDuo(userId:string,id:string){return atomic(this.prisma,async tx=>{await allowed(tx,[userId]);return this.view(tx,await this.getDuo(tx,userId,id),userId);});}
  async listDuos(userId:string,after?:string) {
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId]);
      const rows=await tx.duo.findMany({where:{members:{some:{userId}},...(after?{id:{gt:after}}:{})},include:duoInclude,orderBy:{id:'asc'},take:100});
      return Promise.all(rows.map(row=>this.view(tx,row,userId)));
    });
  }
  async selectDuo(userId:string,id:string|null) {
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId]);if(id)await duoMember(tx,userId,id);
      const user=await tx.user.findUniqueOrThrow({where:{id:userId},select:{activeDuoId:true}});
      if(user.activeDuoId!==id){
        await tx.duoMember.updateMany({where:{userId},data:CLEAR_AVAILABILITY});
        if(user.activeDuoId)await invalidatePendingDuos(tx,[user.activeDuoId]);
        await tx.user.update({where:{id:userId},data:{activeDuoId:id}});
      }
      return {activeDuoId:id};
    });
  }
  async availability(userId:string,id:string,from:Date|null,until:Date|null,regionCode?:string,cellLat?:number,cellLng?:number) {
    availabilityInput(from,until,regionCode,cellLat,cellLng);
    if(from)await this.limitLocationChange(userId);
    return atomic(this.prisma,async tx=>{
      const data=availabilityInput(from,until,regionCode,cellLat,cellLng);
      const duo=await duoMember(tx,userId,id);
      const user=await tx.user.findUniqueOrThrow({where:{id:userId},include:{profile:true}});
      if(from&&(user.activeDuoId!==id||!user.emailVerifiedAt||user.profile?.visibility!=='friends_and_discovery'||user.profile.isIncognito))throw new ForbiddenException('Select the duo, verify email and enable discovery first');
      const own=duo.members.find(m=>m.userId===userId)!;
      if(+(own.availableFrom??0)!==+(data.availableFrom??0)||+(own.availableUntil??0)!==+(data.availableUntil??0)||own.regionCode!==data.regionCode||own.cellLat!==data.cellLat||own.cellLng!==data.cellLng){
        await tx.duoMember.update({where:{duoId_userId:{duoId:id,userId}},data});
        await invalidatePendingDuos(tx,[id]);
      }
      return {updated:true};
    });
  }
  async updateDuo(userId:string,id:string,name?:string,description?:string,interests?:string[]) {
    if(name!==undefined&&(!name.trim()||name.trim().length>80)||description!==undefined&&description.length>500||interests!==undefined&&(interests.length>20||interests.some(x=>x.length>60)))throw new BadRequestException('Invalid duo details');
    if(name===undefined&&description===undefined&&interests===undefined)throw new BadRequestException('No duo details provided');
    return atomic(this.prisma,async tx=>{await duoMember(tx,userId,id);return this.view(tx,await tx.duo.update({where:{id},data:{name:name?.trim(),description,interests},include:duoInclude}),userId);});
  }
  private projection(user:ProfileUser,self:boolean) {
    const p=user.profile;
    return {id:user.id,username:user.username,displayName:user.displayName,...(self?{email:user.email,dateOfBirth:user.dateOfBirth,status:user.status,activeDuoId:user.activeDuoId}:{}),profile:p?{bio:p.bio,interests:p.interests,...(self?{timezone:p.timezone,radiusKm:p.radiusKm,isIncognito:p.isIncognito,visibility:p.visibility}: {})}:null};
  }
}
