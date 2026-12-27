import {BadRequestException,Injectable,NotFoundException} from '@nestjs/common';
import {PrismaService} from '../prisma.service';
import {atomic} from '../common/policy';
import {isUUID} from 'class-validator';
@Injectable()
export class ProgressionService{
 constructor(private readonly db:PrismaService){}
 async memories(userId:string,after?:string){
  if(after!==undefined&&!isUUID(after))throw new BadRequestException('Invalid cursor');
  const rows=await this.db.memory.findMany({where:{userId,...(after?{id:{gt:after}}:{})},orderBy:{id:'asc'},take:51});
  return {items:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
 }
 async save(userId:string,activityId:string,note:string){
  note=note.trim();if(!note||note.length>2000)throw new BadRequestException('Invalid memory');
  return atomic(this.db,async tx=>{
   if(!await tx.activityMember.findFirst({where:{activityId,userId,response:'ACCEPTED',activity:{status:'COMPLETED'}},select:{activityId:true}}))throw new NotFoundException('Completed activity unavailable');
   return tx.memory.upsert({where:{userId_activityId:{userId,activityId}},create:{userId,activityId,note},update:{note}});
  });
 }
 async remove(userId:string,id:string){await this.db.memory.deleteMany({where:{id,userId}});return {removed:true};}
}
