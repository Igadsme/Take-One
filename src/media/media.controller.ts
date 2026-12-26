import {Controller,Get,Param,ParseUUIDPipe,Post,Req,UploadedFile,UseGuards,UseInterceptors} from '@nestjs/common';
import {FileInterceptor} from '@nestjs/platform-express';
import {AuthGuard} from '../auth/auth.guard';
import {MediaService} from './media.service';
type R={user:{userId:string}};
type File={buffer:Buffer;size:number};
@Controller('api/v1')
@UseGuards(AuthGuard)
export class MediaController{
 constructor(private readonly service:MediaService){}
 @Post('media')@UseInterceptors(FileInterceptor('file',{limits:{fileSize:5*1024*1024,files:1,fields:0}}))upload(@Req()r:R,@UploadedFile()file:File){return this.service.upload(r.user.userId,file,false);}
 @Post('profiles/me/photo')@UseInterceptors(FileInterceptor('file',{limits:{fileSize:5*1024*1024,files:1,fields:0}}))photo(@Req()r:R,@UploadedFile()file:File){return this.service.upload(r.user.userId,file,true);}
 @Get('profiles/:username/photo')profile(@Req()r:R,@Param('username')username:string){return this.service.photo(r.user.userId,username);}
 @Get('media/:id')get(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.get(r.user.userId,id);}
}
