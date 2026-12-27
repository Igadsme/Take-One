import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Delete,Get,Param,ParseUUIDPipe,Patch,Post,Query,Req,UseGuards} from '@nestjs/common';
import {IsBoolean,IsIn,IsString,MaxLength,MinLength} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {OperationsService} from './operations.service';
class PreferencesDto{@IsBoolean()enabled!:boolean;}
class DeviceDto{@IsString()@MinLength(8)@MaxLength(512)token!:string;@IsIn(['IOS','ANDROID'])platform!:string;}
type R={user:{userId:string}};
@Controller('api/v1/notifications')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class OperationsController{
 constructor(private readonly service:OperationsService){}
 @Patch('preferences')prefs(@Req()r:R,@Body()d:PreferencesDto){return this.service.preferences(r.user.userId,d.enabled);}
 @Post('devices')device(@Req()r:R,@Body()d:DeviceDto){return this.service.device(r.user.userId,d.token,d.platform);}
 @Delete('devices/:id')removeDevice(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.removeDevice(r.user.userId,id);}
 @Get()list(@Req()r:R){return this.service.notifications(r.user.userId);}
 @Get('page')page(@Req()r:R,@Query('after')after?:string){return this.service.page(r.user.userId,after);}
 @Post('read-all')readAll(@Req()r:R){return this.service.readAll(r.user.userId);}
 @Get('unread')unread(@Req()r:R){return this.service.unread(r.user.userId);}
 @Post(':id/read')read(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.read(r.user.userId,id);}
}
