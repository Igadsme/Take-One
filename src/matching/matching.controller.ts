import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Get,Param,Post,Query,Req,UseGuards,ParseUUIDPipe,ParseIntPipe} from '@nestjs/common';
import {IsEnum,IsUUID} from 'class-validator';
import {MatchVoteChoice} from '@prisma/client';
import {AuthGuard} from '../auth/auth.guard';
import {MatchingService} from './matching.service';
type ReqUser={user:{userId:string}};
class ProposalDto {@IsUUID() duoId!:string;@IsUUID() targetId!:string;}
class VoteDto {@IsEnum(MatchVoteChoice) choice!:MatchVoteChoice;}
@Controller('api/v1')
@ApiBearerAuth()
@UseGuards(AuthGuard)
export class MatchingController {
 constructor(private readonly service:MatchingService){}
 @Get('duos/:id/discovery') discover(@Req() req:ReqUser,@Param('id',ParseUUIDPipe) id:string,@Query('after') after?:string,@Query('limit',new ParseIntPipe({optional:true})) limit?:number){return this.service.discover(req.user.userId,id,after,limit);}
 @Post('proposals') propose(@Req()req:ReqUser,@Body()dto:ProposalDto){return this.service.propose(req.user.userId,dto.duoId,dto.targetId);}
 @Get('proposals') list(@Req()req:ReqUser,@Query('before',new ParseUUIDPipe({optional:true})) before?:string,@Query('limit',new ParseIntPipe({optional:true})) limit?:number){return this.service.list(req.user.userId,before,limit);}
 @Get('proposals/:id') detail(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string){return this.service.detail(req.user.userId,id);}
 @Get('matches') matches(@Req()req:ReqUser,@Query('before',new ParseUUIDPipe({optional:true})) before?:string,@Query('limit',new ParseIntPipe({optional:true})) limit?:number){return this.service.list(req.user.userId,before,limit,true);}
 @Post('matches/:id/end') end(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string){return this.service.endMatch(req.user.userId,id);}
 @Post('proposals/:id/vote') vote(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string,@Body()dto:VoteDto){return this.service.vote(req.user.userId,id,dto.choice);}
 @Post('proposals/:id/cancel') cancel(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string){return this.service.cancel(req.user.userId,id);}
}
