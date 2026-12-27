import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Delete,Get,Param,ParseUUIDPipe,Put,Query,Req,UseGuards} from '@nestjs/common';
import {IsString,MaxLength,MinLength} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {ProgressionService} from './progression.service';
class MemoryDto{@IsString()@MinLength(1)@MaxLength(2000)note!:string;}
type R={user:{userId:string}};
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/v1/memories')
export class ProgressionController{
 constructor(private readonly service:ProgressionService){}
 @Get()list(@Req()r:R,@Query('after')after?:string){return this.service.memories(r.user.userId,after);}
 @Put('activities/:id')save(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:MemoryDto){return this.service.save(r.user.userId,id,d.note);}
 @Delete(':id')remove(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.remove(r.user.userId,id);}
}
