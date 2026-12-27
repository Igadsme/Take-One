import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { MatchVoteChoice, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { allowed, atomic, DB, duoMember, notify, pairKey, visible } from '../common/policy';
import { compatibleLocations } from '../social/duo-location';
import {permitIdentity} from '../auth/identity-throttle';
import {decodeDiscoveryCursor,encodeDiscoveryCursor,pageLimit} from './matching-cursor';

const DAY=86400000;
const LIVE=['PENDING','VOTING'] as const;
const live=(status:string)=>status==='PENDING'||status==='VOTING';
const candidateInclude={members:{include:{user:{include:{profile:true}}}}} as const;
type Candidate=Prisma.DuoGetPayload<{include:typeof candidateInclude}>;
const locations=(...duos:Candidate[])=>duos.flatMap(d=>d.members.map(m=>({...m,radiusKm:m.user.profile?.radiusKm??0})));
export function eligible(duo:Candidate, now:Date) {
  if(duo.status!=='ACTIVE'||duo.members.length!==2) return false;
  return duo.members.every(m=>m.acceptedAt && m.user.status==='ACTIVE' && m.user.emailVerifiedAt && m.user.activeDuoId===duo.id && m.user.profile?.visibility==='friends_and_discovery' && !m.user.profile.isIncognito && m.availableFrom && m.availableFrom<=now && m.availableUntil && m.availableUntil>now)&&compatibleLocations(locations(duo));
}
const proposalInclude=(userId:string)=>({participants:{select:{userId:true}},match:{select:{id:true,createdAt:true,endedAt:true,conversation:{select:{id:true}}}},votes:{where:{userId},select:{choice:true}}}) as const;
type Proposal=Prisma.MatchProposalGetPayload<{include:ReturnType<typeof proposalInclude>}>;
type Ranked={id:string;score:number;shared:string[];unionCount:number};
@Injectable()
export class MatchingService {
  constructor(private readonly prisma:PrismaService){}
  private async throttle(scope:string,actor:string,limit:number,ms:number){if(!await permitIdentity(this.prisma,scope,actor,limit,ms))throw new HttpException('Matching request limit reached',HttpStatus.TOO_MANY_REQUESTS);}
  private async pairEligible(db:DB,a:string,b:string,now:Date){
    const result=await db.$queryRaw<{ok:boolean}[]>`SELECT take_one_match_eligible(${a}::uuid,${b}::uuid,(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')) AS ok`;
    return result[0]?.ok===true;
  }
  private async pair(db:DB,a:string,b:string,now:Date){
    if(!await this.pairEligible(db,a,b,now))throw new ForbiddenException('Duos ineligible');
    const members=await db.duoMember.findMany({where:{duoId:{in:[a,b]}},select:{userId:true,availableUntil:true},orderBy:{userId:'asc'}});
    if(members.length!==4||new Set(members.map(m=>m.userId)).size!==4||members.some(m=>!m.availableUntil))throw new ForbiddenException('Duos ineligible');
    return {ids:members.map(m=>m.userId),expiresAt:new Date(+now+DAY)}; // Public fixed deadline never reveals another member's window.
  }
  async discover(userId:string,duoId:string,after?:string,limit=20) {
    pageLimit(limit,50);
    const cursor=after===undefined?undefined:decodeDiscoveryCursor(after,userId,duoId);
    await this.throttle('discovery',userId,120,60000);
    return atomic(this.prisma,async tx=>{
      await duoMember(tx,userId,duoId);const own=await tx.duo.findUniqueOrThrow({where:{id:duoId},include:candidateInclude}),now=new Date();
      if(!eligible(own,now))return {items:[],nextCursor:null};
      const coarse=own.members.every(m=>m.cellLat!==null&&m.cellLng!==null);
      const region=own.members[0].regionCode;
      // Latitude-only prefilter is conservative at poles and across the antimeridian.
      const lat=own.members[0].cellLat??0;
      const bound=23;
      const locationFilter=coarse?Prisma.sql`m."cellLat" BETWEEN ${lat-bound} AND ${lat+bound} AND m."cellLng" IS NOT NULL`:Prisma.sql`m."regionCode"=${region} AND m."cellLat" IS NULL AND m."cellLng" IS NULL`;
      const cooldown=new Date(+now-DAY);
      const afterFilter=cursor?Prisma.sql`WHERE (score<${cursor.score} OR (score=${cursor.score} AND id>${cursor.id}::uuid))`:Prisma.empty;
      // All filtering and scoring happen before LIMIT. A page is a live, stable-key ranking, not a frozen snapshot.
      const rows=await tx.$queryRaw<Ranked[]>(Prisma.sql`
       WITH pool AS (
        SELECT d."id",take_one_public_interests(d."interests") AS tags
        FROM "Duo" d WHERE d."status"='ACTIVE' AND d."id"<>${duoId}::uuid
        AND EXISTS (SELECT 1 FROM "DuoMember" m WHERE m."duoId"=d."id" AND m."availableFrom"<=(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND m."availableUntil">(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') AND ${locationFilter})
        AND take_one_match_eligible(${duoId}::uuid,d."id",(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
        AND NOT EXISTS (
          SELECT 1 FROM "MatchProposal" p LEFT JOIN "Match" mt ON mt."proposalId"=p."id"
          WHERE p."duoAId"=least(${duoId}::uuid,d."id") AND p."duoBId"=greatest(${duoId}::uuid,d."id")
          AND ((p."status" IN ('PENDING','VOTING') AND p."expiresAt">(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
            OR (p."status" IN ('DECLINED','CANCELLED') AND p."finalizedAt">(${cooldown.toISOString()}::timestamptz AT TIME ZONE 'UTC'))
            OR (mt."id" IS NOT NULL AND (mt."endedAt" IS NULL OR mt."endedAt">(${cooldown.toISOString()}::timestamptz AT TIME ZONE 'UTC'))))
        )
       ), common AS (
         SELECT id,tags,ARRAY(SELECT unnest(tags) INTERSECT SELECT unnest(take_one_public_interests(${own.interests}::text[])) ORDER BY 1) AS shared,
           cardinality(ARRAY(SELECT unnest(tags) UNION SELECT unnest(take_one_public_interests(${own.interests}::text[])))) AS "unionCount" FROM pool
       ), ranked AS (
         SELECT id,shared,"unionCount",coalesce(100*cardinality(shared)/nullif("unionCount",0),0)::int AS score FROM common
       )
       SELECT id,score,shared,"unionCount" FROM ranked ${afterFilter} ORDER BY score DESC,id ASC LIMIT ${limit+1}
      `);
      const page=rows.slice(0,limit);
      const safe=await tx.duo.findMany({where:{id:{in:page.map(r=>r.id)}},select:{id:true,name:true,description:true,members:{select:{userId:true,user:{select:{username:true,displayName:true}}},orderBy:{userId:'asc'}}}});
      const byId=new Map(safe.map(d=>[d.id,d]));
      const items=page.map(r=>{const d=byId.get(r.id)!;return {id:d.id,name:d.name,description:d.description,sharedInterests:r.shared,score:r.score,scoreBreakdown:{sharedInterestCount:r.shared.length,distinctInterestCount:r.unionCount},locationMode:coarse?'APPROXIMATE_RADIUS':'REGION_ONLY',members:d.members.map(m=>({id:m.userId,username:m.user.username,displayName:m.user.displayName}))};});
      return {items,nextCursor:rows.length>limit?encodeDiscoveryCursor(userId,duoId,page[page.length-1]):null};
    });
  }
  private exclusion(a:string,b:string,now:Date):Prisma.MatchProposalWhereInput {
    const since=new Date(+now-DAY);
    return {duoAId:a,duoBId:b,OR:[{status:{in:[...LIVE]},expiresAt:{gt:now}},{status:{in:['DECLINED','CANCELLED']},finalizedAt:{gt:since}},{match:{is:{OR:[{endedAt:null},{endedAt:{gt:since}}]}}}]};
  }
  async propose(userId:string,ownId:string,targetId:string){
    if(ownId===targetId)throw new BadRequestException('Distinct duos required');
    await this.throttle('match-propose',userId,20,3600000);
    return atomic(this.prisma,async tx=>{
      await duoMember(tx,userId,ownId);const now=new Date(),{ids,expiresAt}=await this.pair(tx,ownId,targetId,now);
      const [duoAId,duoBId]=[ownId,targetId].sort();
      await tx.matchProposal.updateMany({where:{duoAId,duoBId,status:{in:[...LIVE]},expiresAt:{lte:now}},data:{status:'EXPIRED',finalizedAt:now}});
      if(await tx.matchProposal.count({where:this.exclusion(duoAId,duoBId,now)}))throw new ConflictException('Proposal unavailable');
      const proposal=await tx.matchProposal.create({data:{duoAId,duoBId,status:'VOTING',expiresAt,createdAt:now,participants:{create:ids.map(userId=>({userId}))}},include:proposalInclude(userId)});
      for(const id of ids) await notify(tx,id,'MATCH_PROPOSAL',{id:proposal.id});
      return this.summary(proposal,now);
    });
  }
  private async participant(db:DB,id:string,userId:string){
    await allowed(db,[userId]);
    const proposal=await db.matchProposal.findFirst({where:{id,participants:{some:{userId}}},include:proposalInclude(userId)});
    if(!proposal)throw new NotFoundException('Proposal unavailable');
    return proposal;
  }
  private summary(p:Proposal,now:Date){
    const expired=live(p.status)&&p.expiresAt<=now;
    return {id:p.id,duoAId:p.duoAId,duoBId:p.duoBId,status:expired?'EXPIRED':p.status,createdAt:p.createdAt,expiresAt:p.expiresAt,finalizedAt:expired?p.expiresAt:p.finalizedAt,ownVote:p.votes[0]?.choice??null,
      match:p.match?{id:p.match.id,createdAt:p.match.createdAt,endedAt:p.match.endedAt,conversationId:p.match.endedAt?null:p.match.conversation?.id??null}:null};
  }
  private async closeExpired(tx:DB,p:Proposal,now:Date){
    if(!live(p.status)||p.expiresAt>now)return false;
    await tx.matchProposal.update({where:{id:p.id},data:{status:'EXPIRED',finalizedAt:now}});
    return true;
  }
  private async closeNotice(tx:DB,p:Proposal,kind:string){
    for(const r of p.participants)if(await tx.user.count({where:{id:r.userId,status:'ACTIVE'}}))await notify(tx,r.userId,kind,{id:p.id});
  }
  async vote(userId:string,id:string,choice:MatchVoteChoice){
    if(!Object.values(MatchVoteChoice).includes(choice))throw new BadRequestException('Invalid vote');
    const result=await atomic(this.prisma,async tx=>{
      const p=await this.participant(tx,id,userId),now=new Date();
      if(await this.closeExpired(tx,p,now))return null;
      if(!live(p.status)){
        // A lost response can be retried without creating another match, ballot or notification.
        if((p.status==='MATCHED'||p.status==='DECLINED')&&p.votes[0]?.choice===choice)return {id,status:p.status,...(p.status==='MATCHED'&&p.match?{matchId:p.match.id}:{})};
        throw new ConflictException('Proposal closed');
      }
      if(!await this.pairEligible(tx,p.duoAId,p.duoBId,now)){
        await tx.matchProposal.update({where:{id},data:{status:'INVALIDATED',finalizedAt:now}});return null;
      }
      const members=await tx.duoMember.findMany({where:{duoId:{in:[p.duoAId,p.duoBId]}},select:{userId:true},orderBy:{userId:'asc'}});
      const ids=members.map(m=>m.userId);
      if(ids.length!==4||new Set(ids).size!==4||ids.length!==p.participants.length||!ids.every(x=>p.participants.some(r=>r.userId===x)))throw new ForbiddenException('Duos ineligible');
      if(p.votes[0]?.choice===choice)return {id,status:'VOTING'};
      // Update the same proposal row on every new ballot so concurrent voters serialize.
      await tx.matchProposal.update({where:{id},data:{status:'VOTING'}});
      await tx.matchVote.upsert({where:{proposalId_userId:{proposalId:id,userId}},create:{proposalId:id,userId,choice},update:{choice}});
      if(choice!=='INTERESTED'){
        await tx.matchProposal.update({where:{id},data:{status:'DECLINED',finalizedAt:now}});await this.closeNotice(tx,p,'MATCH_PROPOSAL_CLOSED');return {id,status:'DECLINED'};
      }
      const count=await tx.matchVote.count({where:{proposalId:id,userId:{in:ids},choice:'INTERESTED'}});
      if(count!==4)return {id,status:'VOTING'};
      // Recheck against the wall clock just before committing unanimous consent.
      const finalNow=new Date();
      if(p.expiresAt<=finalNow||!await this.pairEligible(tx,p.duoAId,p.duoBId,finalNow)){
        await tx.matchProposal.update({where:{id},data:{status:p.expiresAt<=finalNow?'EXPIRED':'INVALIDATED',finalizedAt:finalNow}});
        return null;
      }
      const match=await tx.match.create({data:{proposalId:id,pairKey:pairKey(p.duoAId,p.duoBId),createdAt:finalNow,conversation:{create:{kind:'MATCH',members:{create:ids.map(userId=>({userId}))}}}}});
      await tx.matchProposal.update({where:{id},data:{status:'MATCHED',finalizedAt:finalNow}});
      for(const participant of ids)await notify(tx,participant,'MATCH_CREATED',{matchId:match.id});
      return {id,status:'MATCHED',matchId:match.id};
    });
    if(!result)throw new ConflictException('Proposal closed');
    return result;
  }
  async list(userId:string,before?:string,limit=100,matchedOnly=false) {
    pageLimit(limit,100);
    return atomic(this.prisma,async tx=>{
      await allowed(tx,[userId]);
      const scope:Prisma.MatchProposalWhereInput={participants:{some:{userId}},...(matchedOnly?{status:'MATCHED'}:{})};
      const cursor=before?await tx.matchProposal.findFirst({where:{...scope,id:before},select:{id:true,createdAt:true}}):null;
      if(before&&!cursor)throw new BadRequestException('Invalid proposal cursor');
      const rows=await tx.matchProposal.findMany({where:{...scope,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},include:proposalInclude(userId),orderBy:[{createdAt:'desc'},{id:'desc'}],take:limit});
      const now=new Date();return rows.map(p=>this.summary(p,now));
    });
  }
  async detail(userId:string,id:string){
    return atomic(this.prisma,async tx=>{
      const p=await this.participant(tx,id,userId),now=new Date(),summary=this.summary(p,now);
      const visibleLive=live(p.status)&&p.expiresAt>now&&await this.pairEligible(tx,p.duoAId,p.duoBId,now);
      const matched=p.status==='MATCHED'&&p.match&&!p.match.endedAt;
      if(!visibleLive&&!matched)return {...summary,duos:[]};
      const duos=await tx.duo.findMany({where:{id:{in:[p.duoAId,p.duoBId]}},include:candidateInclude,orderBy:{id:'asc'}});
      // Respect current privacy even for a previous match. Historic responses do not re-expose profiles.
      const ids=p.participants.map(r=>r.userId);
      if(await tx.block.count({where:{blockerId:{in:ids},blockedId:{in:ids}}}))return {...summary,duos:[]};
      for(const duo of duos)for(const m of duo.members)if(!await visible(tx,userId,m.user))return {...summary,duos:[]};
      return {...summary,duos:duos.map(d=>({id:d.id,name:d.name,members:d.members.map(m=>({id:m.userId,username:m.user.username,displayName:m.user.displayName}))}))};
    });
  }
  async cancel(userId:string,id:string){
    const result=await atomic(this.prisma,async tx=>{
      const p=await this.participant(tx,id,userId),now=new Date();
      if(await this.closeExpired(tx,p,now))return null;
      if(p.status==='MATCHED'){
        const changed=await tx.match.updateMany({where:{proposalId:id,endedAt:null},data:{endedAt:now}});
        if(changed.count)await this.closeNotice(tx,p,'MATCH_ENDED');
        return {ended:true};
      }
      if(p.status==='CANCELLED')return {cancelled:true};
      if(!live(p.status))throw new ConflictException('Proposal closed');
      await tx.matchProposal.update({where:{id},data:{status:'CANCELLED',finalizedAt:now}});await this.closeNotice(tx,p,'MATCH_PROPOSAL_CLOSED');
      return {cancelled:true};
    });
    if(!result)throw new ConflictException('Proposal closed');
    return result;
  }
  async endMatch(userId:string,matchId:string){
    const p=await this.prisma.match.findFirst({where:{id:matchId,proposal:{participants:{some:{userId}}}},select:{proposalId:true}});
    if(!p)throw new NotFoundException('Match unavailable');
    return this.cancel(userId,p.proposalId);
  }
}
