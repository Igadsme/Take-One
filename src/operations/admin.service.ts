import {BadRequestException,ConflictException,ForbiddenException,Injectable,NotFoundException} from '@nestjs/common';
import {PrismaService} from '../prisma.service';
import {atomic,DB} from '../common/policy';
import {isUUID} from 'class-validator';
@Injectable()
export class AdminService{
 constructor(private readonly db:PrismaService){}
 private async admin(tx:DB,id:string){if(!await tx.user.findFirst({where:{id,status:'ACTIVE',role:'ADMIN'},select:{id:true}}))throw new ForbiddenException();}
 async metrics(actor:string){
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);const now=new Date();
   const [users,activities,proposals,jobs,openReports,overdue,oldest]=await Promise.all([
    tx.user.groupBy({by:['status'],_count:{_all:true}}),
    tx.activity.groupBy({by:['mode','status'],_count:{_all:true}}),
    tx.matchProposal.groupBy({by:['status'],_count:{_all:true}}),
    tx.job.groupBy({by:['kind','state'],_count:{_all:true}}),
    tx.report.count({where:{status:'OPEN'}}),
    tx.job.count({where:{state:'PENDING',runAt:{lte:new Date(+now-60000)}}}),
    tx.job.findFirst({where:{state:'PENDING',runAt:{lte:now}},orderBy:{runAt:'asc'},select:{runAt:true}})
   ]);
   return {at:now,users,activities,proposals,jobs,openReports,overdueJobs:overdue,oldestReadyJobAgeSeconds:oldest?Math.max(0,Math.floor((+now-+oldest.runAt)/1000)):0};
  });
 }
 async jobs(actor:string,after?:string){
  if(after!==undefined&&!isUUID(after))throw new BadRequestException('Invalid cursor');
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);
   const rows=await tx.job.findMany({where:{state:'DEAD',...(after?{id:{gt:after}}:{})},orderBy:{id:'asc'},take:51,select:{id:true,kind:true,state:true,attempts:true,runAt:true,updatedAt:true}});
   return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
  });
 }
 async retry(actor:string,id:string){
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);const job=await tx.job.findUnique({where:{id}});
   if(!job)throw new NotFoundException('Job unavailable');
   if(job.state!=='DEAD'||!['PUSH','DELETE_MEDIA'].includes(job.kind))throw new ConflictException('Job not replayable');
   await tx.job.update({where:{id},data:{state:'PENDING',attempts:0,lockedUntil:null,runAt:new Date()}});
   await tx.auditEvent.create({data:{actorId:actor,targetId:id,action:'RETRY_DEAD_JOB'}});
   return {id,state:'PENDING'};
  });
 }
 async audit(actor:string,after?:string){
  if(after!==undefined&&!isUUID(after))throw new BadRequestException('Invalid cursor');
  return atomic(this.db,async tx=>{
   await this.admin(tx,actor);const rows=await tx.auditEvent.findMany({where:after?{id:{gt:after}}:{},orderBy:{id:'asc'},take:51});
   return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
  });
 }
}
