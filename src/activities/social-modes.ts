import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DB, duoMember, pairKey } from '../common/policy';
import { randomInt } from 'node:crypto';
export const PLOT_TWISTS=['Coffee and conversation','Board game cafe','Museum visit','Group walk in a public park'] as const;
export const plotTwist=()=>PLOT_TWISTS[randomInt(PLOT_TWISTS.length)];
export const modeRole=(mode:string,index:number)=>index===0?'ORGANIZER':mode==='WINGMAN'&&index===1?'WINGMAN':mode==='SETUP'||mode==='WINGMAN'?'GUEST':'PARTICIPANT';
export function validateMode(mode:string,count:number){
 if(mode==='WINGMAN'&&(count<2||count>3))throw new BadRequestException('Wingman requires a requester, one wingman and optionally one guest');
 if(mode==='SETUP'&&count!==3)throw new BadRequestException('Setup requires an organizer and two guests');
 if(mode==='PLOT_TWIST'&&(count<2||count>4))throw new BadRequestException('Plot Twist requires two to four participants');
 if(mode==='EMERGENCY_TWO_MAN')throw new BadRequestException('Use the Emergency 2-Man duo invitation endpoint');
}
export async function emergencyPair(db:DB,userId:string,source:string,target:string){
 if(source===target)throw new BadRequestException('Distinct duos required');
 await duoMember(db,userId,source);
 const now=new Date();
 const ok=await db.$queryRaw<{ok:boolean}[]>`SELECT take_one_match_eligible(${source}::uuid,${target}::uuid,(${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')) AS ok`;
 if(!ok[0]?.ok)throw new ForbiddenException('Duos unavailable');
 const members=await db.duoMember.findMany({where:{duoId:{in:[source,target]}},select:{duoId:true,userId:true},orderBy:{userId:'asc'}});
 if(members.length!==4||new Set(members.map(m=>m.userId)).size!==4)throw new ForbiddenException('Duos unavailable');
 return {members,pairKey:pairKey(source,target)};
}
