import {ForbiddenException} from '@nestjs/common';
import {Activity} from '@prisma/client';
import {DB,allowed,notify} from '../common/policy';
import {z} from 'zod';
export const reminderPayload=z.object({activityId:z.string().uuid(),revision:z.number().int().positive(),minutes:z.union([z.literal(1440),z.literal(60)])}).strict();
export async function scheduleMissionReminders(tx:DB,a:Activity,now=new Date()){
 if(a.mode!=='MISSION'||a.status!=='ACTIVE'||!a.scheduledAt||a.scheduledAt<=now)return;
 for(const minutes of [1440,60]){
  const runAt=new Date(+a.scheduledAt-minutes*60000);
  if(runAt<=now)continue;
  const dedupeKey='mission-reminder:'+a.id+':'+a.revision+':'+minutes;
  await tx.job.upsert({where:{dedupeKey},create:{kind:'MISSION_REMINDER',payload:{activityId:a.id,revision:a.revision,minutes},runAt,dedupeKey},update:{}});
 }
}
export async function cancelMissionReminders(tx:DB,id:string){
 await tx.job.updateMany({where:{kind:'MISSION_REMINDER',state:{in:['PENDING','RUNNING']},payload:{path:['activityId'],equals:id}},data:{state:'DONE',lockedUntil:null}});
}
export async function deliverMissionReminder(tx:DB,payload:unknown,now=new Date()){
 const {activityId,revision,minutes}=reminderPayload.parse(payload);
 const a=await tx.activity.findUnique({where:{id:activityId},include:{members:true}});
 if(!a||a.mode!=='MISSION'||a.status!=='ACTIVE'||a.revision!==revision||a.expiresAt<=now||!a.scheduledAt||a.scheduledAt<=now||a.members.some(m=>m.response!=='ACCEPTED'))return;
 if(+a.scheduledAt-minutes*60000>+now)return;
 try{await allowed(tx,a.members.map(m=>m.userId));}catch(e){if(e instanceof ForbiddenException)return;throw e;}
 for(const m of a.members)await notify(tx,m.userId,'MISSION_REMINDER',{activityId,revision,minutes},'mission-notice:'+activityId+':'+revision+':'+minutes+':'+m.userId);
}
