import {ApiBearerAuth} from '@nestjs/swagger';
import {Body,Controller,Get,Post,Req,UseGuards} from '@nestjs/common';
import {IsEmail,IsString,MaxLength,MinLength} from 'class-validator';
import {Throttle} from '@nestjs/throttler';
import {AuthGuard} from './auth.guard';
import {AccountService} from './account.service';
class EmailDto{@IsEmail()@MaxLength(254)email!:string;}
class TokenDto{@IsString()@MinLength(32)@MaxLength(128)token!:string;}
class ResetDto extends TokenDto{@IsString()@MinLength(12)@MaxLength(128)password!:string;}
class ChangeDto{@IsString()@MaxLength(128)currentPassword!:string;@IsString()@MinLength(12)@MaxLength(128)password!:string;}
type R={user:{userId:string}};
@Controller('api/v1/auth')
@Throttle({default:{limit:10,ttl:60000}})
export class AccountController{
 constructor(private readonly service:AccountService){}
 @Post('verification/request')verifyRequest(@Body()d:EmailDto){return this.service.request(d.email,'VERIFY');}
 @Post('verification/confirm')verify(@Body()d:TokenDto){return this.service.consume(d.token,'VERIFY');}
 @Post('password/request')resetRequest(@Body()d:EmailDto){return this.service.request(d.email,'RESET');}
 @Post('password/reset')reset(@Body()d:ResetDto){return this.service.consume(d.token,'RESET',d.password);}
 @Get('sessions')@ApiBearerAuth()
@UseGuards(AuthGuard)sessions(@Req()r:R){return this.service.sessions(r.user.userId);}
 @Post('password/change')@ApiBearerAuth()
@UseGuards(AuthGuard)change(@Req()r:R,@Body()d:ChangeDto){return this.service.change(r.user.userId,d.currentPassword,d.password);}
}
