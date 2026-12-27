import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Delete,Get,Param,ParseIntPipe,ParseUUIDPipe,Post,Query,Req,UseGuards} from '@nestjs/common';
import {IsString,IsUUID,IsOptional,MaxLength,MinLength} from 'class-validator';
import {AuthGuard} from '../auth/auth.guard';
import {ChatService} from './chat.service';
type R={user:{userId:string}};
class OpenDto{@IsUUID()targetId!:string;}
class ReceiptDto{@IsOptional()@IsUUID()messageId?:string;}
class MessageDto{@IsString()@MinLength(1)@MaxLength(100)clientId!:string;@IsString()@MaxLength(4000)text!:string;@IsOptional()@IsUUID()mediaId?:string;}
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/v1/conversations')
export class ChatController {
 constructor(private readonly service:ChatService){}
 @Get()list(@Req()r:R){return this.service.list(r.user.userId);}
 @Post()open(@Req()r:R,@Body()d:OpenDto){return this.service.open(r.user.userId,d.targetId);}
 @Get(':id/messages')history(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Query('before')before?:string){return this.service.history(r.user.userId,id,before);}
 @Post(':id/messages')send(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:MessageDto){return this.service.send(r.user.userId,id,d.clientId,d.text,d.mediaId);}
 @Get(':id/sync')sync(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Query('after',new ParseIntPipe({optional:true}))after?:number){return this.service.sync(r.user.userId,id,after);}
 @Post(':id/read')read(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ReceiptDto={}){return this.service.read(r.user.userId,id,d.messageId);}
 @Post(':id/delivered')delivered(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Body()d:ReceiptDto){return this.service.receipt(r.user.userId,id,'delivered',d?.messageId);}
 @Post(':id/unarchive')unarchive(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.archive(r.user.userId,id,false);}
 @Post(':id/archive')archive(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.archive(r.user.userId,id);}
 @Delete(':id/messages/:messageId')remove(@Req()r:R,@Param('id',ParseUUIDPipe)id:string,@Param('messageId',ParseUUIDPipe)messageId:string){return this.service.remove(r.user.userId,id,messageId);}
}
