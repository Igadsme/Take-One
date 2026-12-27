import {ApiBearerAuth} from '@nestjs/swagger';
import { Body, Controller, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { IsEmail, IsISO8601, IsOptional, IsString, MinLength, MaxLength, Matches, IsUUID } from 'class-validator';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
class RegisterDto { @IsEmail() @MaxLength(254) email!: string; @IsString() @MinLength(3) @MaxLength(32) @Matches(/^[A-Za-z0-9_]+$/) username!: string; @IsString() @MinLength(1) @MaxLength(100) displayName!: string; @IsString() @MinLength(12) @MaxLength(128) password!: string; @IsISO8601({ strict: true }) dateOfBirth!: string; }
class LoginDto { @IsEmail() @MaxLength(254) email!: string; @IsString() @MaxLength(128) password!: string; @IsOptional() @IsString() @MaxLength(100) deviceName?: string; }
class RefreshDto { @IsString() @MinLength(1) @MaxLength(128) refreshToken!: string; @IsUUID() sessionId!: string; }
@Controller('api/v1/auth')
@Throttle({default:{limit:15,ttl:60000}})
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post('register') register(@Body() dto: RegisterDto) { return this.auth.register(dto); }
  @Post('login') login(@Body() dto: LoginDto) { return this.auth.login(dto.email, dto.password, dto.deviceName); }
  @Post('reactivate') reactivate(@Body() dto: LoginDto) {return this.auth.reactivate(dto.email,dto.password);}
  @Post('refresh') refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refreshToken, dto.sessionId); }
  @ApiBearerAuth()
@UseGuards(AuthGuard)
  @Post('logout') logout(@Req() request: { user: { userId: string; sessionId: string } }, @Headers('x-session-id') selected?: string) { return this.auth.logout(request.user.userId, selected || request.user.sessionId); }
  @ApiBearerAuth()
@UseGuards(AuthGuard)
  @Post('logout-all') logoutAll(@Req() request: { user: { userId: string } }) { return this.auth.logoutAll(request.user.userId); }
}
