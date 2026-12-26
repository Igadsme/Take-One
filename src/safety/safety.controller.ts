import {Body,Controller,Delete,Get,Param,ParseUUIDPipe,Post,Req,UseGuards} from '@nestjs/common';
import {IsBoolean,IsString,IsUUID,MinLength,MaxLength} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {SafetyService} from './safety.service';
type R={user:{userId:string}};
class ReportDto{@IsUUID()targetId!:string;@IsString()@MinLength(3)@MaxLength(1000)reason!:string;}
class ResolveDto{@IsBoolean()suspend!:boolean;}
@UseGuards(AuthGuard)
@Controller('api/v1')
export class SafetyController{
 constructor(private readonly service:SafetyService){}
 @Post('blocks/:id')block(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.block(r.user.userId,id);}
 @Delete('blocks/:id')unblock(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.unblock(r.user.userId,id);}
 @Get('blocks')blocks(@Req()r:R){return this.service.blocks(r.user.userId);}
 @Post('reports')report(@Req()r:R,@Body()d:ReportDto){return this.service.report(r.user.userId,d.targetId,d.reason);}
 @Post('account/deactivate')deactivate(@Req()r:R){return this.service.deactivate(r.user.userId);}
 @Delete('account')remove(@Req()r:R){return this.service.remove(r.user.userId);}
 @Get('account/export')export(@Req()r:R){return this.service.export(r.user.userId);}
 @Get('admin/reports')reports(@Req()r:R){return this.service.reports(r.user.userId);}
 @Post('admin/reports/:id/resolve')resolve(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ResolveDto){return this.service.resolve(r.user.userId,id,d.suspend);}
}
