import {Body,Controller,Get,Param,Post,Query,Req,UseGuards,ParseUUIDPipe} from '@nestjs/common';
import {IsEnum,IsUUID} from 'class-validator';
import {MatchVoteChoice} from '@prisma/client';
import {AuthGuard} from '../auth/auth.guard';
import {MatchingService} from './matching.service';
type ReqUser={user:{userId:string}};
class ProposalDto {@IsUUID() duoId!:string;@IsUUID() targetId!:string;}
class VoteDto {@IsEnum(MatchVoteChoice) choice!:MatchVoteChoice;}
@Controller('api/v1')
@UseGuards(AuthGuard)
export class MatchingController {
 constructor(private readonly service:MatchingService){}
 @Get('duos/:id/discovery') discover(@Req() req:ReqUser,@Param('id',ParseUUIDPipe) id:string,@Query('after',new ParseUUIDPipe({optional:true})) after?:string){return this.service.discover(req.user.userId,id,after);}
 @Post('proposals') propose(@Req()req:ReqUser,@Body()dto:ProposalDto){return this.service.propose(req.user.userId,dto.duoId,dto.targetId);}
 @Get('proposals') list(@Req()req:ReqUser){return this.service.list(req.user.userId);}
 @Post('proposals/:id/vote') vote(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string,@Body()dto:VoteDto){return this.service.vote(req.user.userId,id,dto.choice);}
 @Post('proposals/:id/cancel') cancel(@Req()req:ReqUser,@Param('id',ParseUUIDPipe)id:string){return this.service.cancel(req.user.userId,id);}
}
