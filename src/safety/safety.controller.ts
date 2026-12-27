import {ApiBearerAuth} from '@nestjs/swagger';
import {BadRequestException,Body,Controller,Delete,Get,Param,ParseUUIDPipe,Post,Query,Req,UseGuards} from '@nestjs/common';
import {IsBoolean,IsIn,IsOptional,IsString,IsUUID,MinLength,MaxLength} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {SafetyService} from './safety.service';
type R={user:{userId:string}};
class ReportDto{@IsUUID()targetId!:string;@IsString()@MinLength(3)@MaxLength(1000)reason!:string;@IsOptional()@IsIn(['USER','MESSAGE','MEDIA'])subjectKind?:'USER'|'MESSAGE'|'MEDIA';@IsOptional()@IsUUID()subjectId?:string;}
class ResolveDto{@IsOptional()@IsBoolean()suspend?:boolean;@IsOptional()@IsIn(['DISMISS','REMOVE_CONTENT','SUSPEND'])resolution?:'DISMISS'|'REMOVE_CONTENT'|'SUSPEND';}
class PasswordDto{@IsString()@MinLength(1)@MaxLength(128)password!:string;}
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/v1')
export class SafetyController{
 constructor(private readonly service:SafetyService){}
 @Post('blocks/:id')block(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.block(r.user.userId,id);}
 @Delete('blocks/:id')unblock(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.unblock(r.user.userId,id);}
 @Get('blocks')blocks(@Req()r:R){return this.service.blocks(r.user.userId);}
 @Get('reports/me')myReports(@Req()r:R){return this.service.myReports(r.user.userId);}
 @Post('reports')report(@Req()r:R,@Body()d:ReportDto){return this.service.report(r.user.userId,d.targetId,d.reason,d.subjectKind,d.subjectId);}
 @Post('account/deactivate')deactivate(@Req()r:R,@Body()d:PasswordDto){return this.service.deactivate(r.user.userId,d.password);}
 @Delete('account')remove(@Req()r:R,@Body()d:PasswordDto){return this.service.remove(r.user.userId,d.password);}
 @Get('account/export')export(@Req()r:R,@Query('offset')offset?:string,@Query('limit')limit?:string){return this.service.export(r.user.userId,offset===undefined?0:Number(offset),limit===undefined?100:Number(limit));}
 @Get('admin/reports')reports(@Req()r:R){return this.service.reports(r.user.userId);}
 @Get('admin/reports/:id')detail(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.reportDetail(r.user.userId,id);}
 @Post('admin/reports/:id/resolve')resolve(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ResolveDto){if((d.resolution===undefined)===(d.suspend===undefined))throw new BadRequestException('Choose exactly one resolution');return this.service.resolve(r.user.userId,id,d.resolution??d.suspend!);}
}
