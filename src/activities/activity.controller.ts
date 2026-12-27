import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Get,Header,Param,ParseUUIDPipe,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import {ArrayMinSize,ArrayMaxSize,IsArray,IsBoolean,IsIn,IsISO8601,IsInt,IsOptional,IsString,IsUUID,MaxLength,MinLength,Min} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {ActivityService,Mode,MODES} from './activity.service';
type R={user:{userId:string}};
class CreateDto{@IsIn(MODES)mode!:Mode;@IsString()@MinLength(1)@MaxLength(120)title!:string;@IsArray()@ArrayMinSize(1)@ArrayMaxSize(7)@IsUUID('all',{each:true})invitees!:string[];@IsOptional()@IsISO8601()scheduledAt?:string;@IsOptional()@IsString()@MaxLength(200)place?:string;}
class EmergencyDto{@IsUUID()sourceDuoId!:string;@IsUUID()targetDuoId!:string;}
class ResponseDto{@IsBoolean()accept!:boolean;@IsOptional()@IsInt()@Min(1)revision?:number;}
class StatusDto{@IsIn(['CANCELLED','COMPLETED'])status!:'CANCELLED'|'COMPLETED';}
class ScheduleDto{@IsISO8601()scheduledAt!:string;@IsOptional()@IsString()@MaxLength(200)place?:string;}
class PollDto{@IsString()@MinLength(1)@MaxLength(160)question!:string;@IsArray()@ArrayMinSize(2)@ArrayMaxSize(8)@IsString({each:true})@MaxLength(100,{each:true})options!:string[];}
class VoteDto{@IsInt()@Min(0)choice!:number;}
class TaskDto{@IsUUID()assigneeId!:string;@IsString()@MinLength(1)@MaxLength(160)title!:string;}
class FeedbackDto{@IsString()@MaxLength(1000)feedback!:string;}
@Controller('api/v1')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class ActivityController{
 constructor(private readonly service:ActivityService){}
 @Post('activities')create(@Req()r:R,@Body()d:CreateDto){return this.service.create(r.user.userId,d.mode,d.title,d.invitees,d.scheduledAt?new Date(d.scheduledAt):undefined,d.place);}
 @Get('duos/:id/emergency-discovery')emergencyDiscovery(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Query('after')after?:string){return this.service.emergencyDiscovery(r.user.userId,id,after);}
 @Post('activities/emergency')emergency(@Req()r:R,@Body()d:EmergencyDto){return this.service.emergency(r.user.userId,d.sourceDuoId,d.targetDuoId);}
 @Get('activities')list(@Req()r:R){return this.service.list(r.user.userId);}
 @Get('activities/:id/calendar')@Header('Content-Type','text/calendar; charset=utf-8')calendar(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.calendar(r.user.userId,id);}
 @Get('activities/:id')detail(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.detail(r.user.userId,id);}
 @Post('activities/:id/respond')respond(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ResponseDto){return this.service.respond(r.user.userId,id,d.accept,d.revision);}
 @Patch('activities/:id/status')status(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:StatusDto){return this.service.transition(r.user.userId,id,d.status);}
 @Patch('activities/:id/schedule')schedule(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ScheduleDto){return this.service.reschedule(r.user.userId,id,new Date(d.scheduledAt),d.place);}
 @Post('activities/:id/polls')poll(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:PollDto){return this.service.poll(r.user.userId,id,d.question,d.options);}
 @Post('activities/:id/polls/:pollId/close')closePoll(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Param('pollId',ParseUUIDPipe)p:string){return this.service.closePoll(r.user.userId,id,p);}
 @Post('activities/:id/polls/:pollId/vote')vote(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Param('pollId',ParseUUIDPipe)p:string,@Body()d:VoteDto){return this.service.vote(r.user.userId,id,p,d.choice);}
 @Post('activities/:id/tasks')task(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:TaskDto){return this.service.task(r.user.userId,id,d.assigneeId,d.title);}
 @Post('activities/:id/tasks/:taskId/done')done(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Param('taskId',ParseUUIDPipe)t:string){return this.service.done(r.user.userId,id,t);}
 @Post('activities/:id/feedback')feedback(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:FeedbackDto){return this.service.feedback(r.user.userId,id,d.feedback);}
 @Get('progression/me')stats(@Req()r:R){return this.service.stats(r.user.userId);}
}
