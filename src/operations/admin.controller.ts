import {ApiBearerAuth} from '@nestjs/swagger';
import {Controller,Get,Param,ParseUUIDPipe,Post,Query,Req,UseGuards} from '@nestjs/common';
import {AuthGuard} from '../auth/auth.guard';
import {AdminService} from './admin.service';
type R={user:{userId:string}};
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('api/v1/admin')
export class AdminController{
 constructor(private readonly service:AdminService){}
 @Get('metrics')metrics(@Req()r:R){return this.service.metrics(r.user.userId);}
 @Get('jobs/dead')jobs(@Req()r:R,@Query('after')after?:string){return this.service.jobs(r.user.userId,after);}
 @Post('jobs/:id/retry')retry(@Req()r:R,@Param('id',ParseUUIDPipe)id:string){return this.service.retry(r.user.userId,id);}
 @Get('audit')audit(@Req()r:R,@Query('after')after?:string){return this.service.audit(r.user.userId,after);}
}
