import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MatchVoteChoice, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, duoMember, friends, notify } from '../common/policy';

import { compatibleLocations } from '../social/duo-location';

type Candidate=Prisma.DuoGetPayload<{include:{members:{include:{user:{include:{profile:true}}}}}}>;
const include={members:{include:{user:{include:{profile:true}}}}} as const;
const locations=(...duos:Candidate[])=>duos.flatMap(d=>d.members.map(m=>({...m,radiusKm:m.user.profile?.radiusKm??0})));
export function eligible(duo:Candidate, now:Date) {
  if(duo.status!=='ACTIVE'||duo.members.length!==2) return false;
  return duo.members.every(m=>m.acceptedAt && m.user.status==='ACTIVE' && m.user.emailVerifiedAt && m.user.activeDuoId===duo.id && m.user.profile?.visibility==='friends_and_discovery' && !m.user.profile.isIncognito && m.availableFrom && m.availableFrom<=now && m.availableUntil && m.availableUntil>now)&&compatibleLocations(locations(duo));
}
@Injectable()
export class MatchingService {
  constructor(private readonly prisma:PrismaService){}
  private async get(db:DB,id:string) {const duo=await db.duo.findUnique({where:{id},include});if(!duo)throw new NotFoundException('Duo unavailable');return duo;}
  private async pair(db:DB,aId:string,bId:string) {
    const a=await this.get(db,aId),b=await this.get(db,bId),now=new Date();
    const ids=[...a.members,...b.members].map(m=>m.userId);
    if(new Set(ids).size!==4||!eligible(a,now)||!eligible(b,now)||!compatibleLocations(locations(a,b)))throw new ForbiddenException('Duos ineligible');
    await allowed(db,ids);
    if(!await friends(db,a.members[0].userId,a.members[1].userId)||!await friends(db,b.members[0].userId,b.members[1].userId))throw new ForbiddenException('Duos ineligible');
    return {a,b,ids};
  }
  async discover(userId:string,duoId:string,after?:string) {
    return atomic(this.prisma,async tx=>{
      await duoMember(tx,userId,duoId);const own=await this.get(tx,duoId),now=new Date();
      if(!eligible(own,now))return {items:[],nextCursor:null};
      const coarse=own.members.every(m=>m.cellLat!==null&&m.cellLng!==null);
      const region=own.members[0].regionCode;
      const locationFilter=coarse?{cellLat:{not:null},cellLng:{not:null}}:{regionCode:region,cellLat:null,cellLng:null};
      const rows=await tx.duo.findMany({where:{status:'ACTIVE',id:{not:duoId,...(after?{gt:after}:{})},members:{every:{...locationFilter,availableFrom:{lte:now},availableUntil:{gt:now}}}},include,orderBy:{id:'asc'},take:50});
      const items=[];
      for(const row of rows){
        if(!eligible(row,now)||!compatibleLocations(locations(own,row)))continue;
        const ids=[...own.members,...row.members].map(m=>m.userId);
        if(new Set(ids).size!==4||await tx.block.count({where:{blockerId:{in:ids},blockedId:{in:ids}}})||!await friends(tx,row.members[0].userId,row.members[1].userId))continue;
        const [a,b]=[duoId,row.id].sort();
        if(await tx.matchProposal.count({where:{duoAId:a,duoBId:b,OR:[{status:{in:['PENDING','VOTING']},expiresAt:{gt:now}},{match:{is:{endedAt:null}}}]}}))continue;
        const shared=[...new Set(own.interests)].filter(x=>row.interests.includes(x));
        items.push({id:row.id,name:row.name,description:row.description,sharedInterests:shared,score:shared.length,locationMode:coarse?'APPROXIMATE_RADIUS':'REGION_ONLY',members:row.members.map(m=>({id:m.userId,username:m.user.username,displayName:m.user.displayName}))});
      }
      return {items:items.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)),nextCursor:rows.length===50?rows[49].id:null};
    });
  }
  async propose(userId:string,ownId:string,targetId:string){
    return atomic(this.prisma,async tx=>{
      await duoMember(tx,userId,ownId);const {ids}=await this.pair(tx,ownId,targetId);
      const [duoAId,duoBId]=[ownId,targetId].sort();
      await tx.matchProposal.updateMany({where:{duoAId,duoBId,status:{in:['PENDING','VOTING']},expiresAt:{lte:new Date()}},data:{status:'EXPIRED'}});
      if(await tx.matchProposal.count({where:{duoAId,duoBId,OR:[{status:{in:['PENDING','VOTING']}},{match:{is:{endedAt:null}}}]}}))throw new ConflictException('Proposal already exists');
      const proposal=await tx.matchProposal.create({data:{duoAId,duoBId,status:'VOTING',expiresAt:new Date(Date.now()+24*3600000)}});
      for(const id of ids) await notify(tx,id,'MATCH_PROPOSAL',{id:proposal.id});
      return proposal;
    });
  }
  private async participant(db:DB,id:string,userId:string) {
    const proposal=await db.matchProposal.findUnique({where:{id},include:{duoA:{include:{members:true}},duoB:{include:{members:true}}}});
    if(!proposal||![...proposal.duoA.members,...proposal.duoB.members].some(m=>m.userId===userId&&m.acceptedAt))throw new NotFoundException('Proposal unavailable');
    return proposal;
  }
  async vote(userId:string,id:string,choice:MatchVoteChoice){
    return atomic(this.prisma,async tx=>{
      const p=await this.participant(tx,id,userId);
      if(!['PENDING','VOTING'].includes(p.status)||p.expiresAt<=new Date())throw new ConflictException('Proposal closed');
      const {ids}=await this.pair(tx,p.duoAId,p.duoBId);
      if(!ids.includes(userId))throw new ForbiddenException();
      await tx.matchVote.upsert({where:{proposalId_userId:{proposalId:id,userId}},create:{proposalId:id,userId,choice},update:{choice}});
      if(choice!=='INTERESTED'){await tx.matchProposal.update({where:{id},data:{status:'DECLINED',finalizedAt:new Date()}});return {id,status:'DECLINED'};}
      const count=await tx.matchVote.count({where:{proposalId:id,userId:{in:ids},choice:'INTERESTED'}});
      if(count!==4)return {id,status:'VOTING'};
      const match=await tx.match.create({data:{proposalId:id,conversation:{create:{kind:'MATCH',members:{create:ids.map(userId=>({userId}))}}}}});
      await tx.matchProposal.update({where:{id},data:{status:'MATCHED',finalizedAt:new Date()}});
      for(const participant of ids)await notify(tx,participant,'MATCH_CREATED',{matchId:match.id});
      return {id,status:'MATCHED',matchId:match.id};
    });
  }
  async list(userId:string) {
    const rows=await this.prisma.matchProposal.findMany({where:{OR:[{duoA:{members:{some:{userId,acceptedAt:{not:null}}}}},{duoB:{members:{some:{userId,acceptedAt:{not:null}}}}}]},include:{match:true,votes:{where:{userId},select:{choice:true}}},orderBy:{createdAt:'desc'},take:100});
    return rows.map(p=>({id:p.id,duoAId:p.duoAId,duoBId:p.duoBId,status:['PENDING','VOTING'].includes(p.status)&&p.expiresAt<=new Date()?'EXPIRED':p.status,expiresAt:p.expiresAt,ownVote:p.votes[0]?.choice??null,match:p.match}));
  }
  async cancel(userId:string,id:string){
    return atomic(this.prisma,async tx=>{
      const p=await this.participant(tx,id,userId);
      if(p.status==='MATCHED'){await tx.match.updateMany({where:{proposalId:id,endedAt:null},data:{endedAt:new Date()}});return {ended:true};}
      if(!['PENDING','VOTING'].includes(p.status))throw new ConflictException('Proposal closed');
      await tx.matchProposal.update({where:{id},data:{status:'CANCELLED',finalizedAt:new Date()}});return {cancelled:true};
    });
  }
}
