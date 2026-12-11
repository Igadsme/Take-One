import { Body, Controller, Headers, Post, Req, UseGuards } from '@nestjs/common';
import { IsEmail, IsISO8601, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';
class RegisterDto { @IsEmail() email!: string; @IsString() @MinLength(3) username!: string; @IsString() @MinLength(1) displayName!: string; @IsString() @MinLength(12) password!: string; @IsISO8601({ strict: true }) dateOfBirth!: string; }
class LoginDto { @IsEmail() email!: string; @IsString() password!: string; @IsOptional() @IsString() deviceName?: string; }
class RefreshDto { @IsString() refreshToken!: string; @IsString() sessionId!: string; }
@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post('register') register(@Body() dto: RegisterDto) { return this.auth.register(dto); }
  @Post('login') login(@Body() dto: LoginDto) { return this.auth.login(dto.email, dto.password, dto.deviceName); }
  @Post('refresh') refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refreshToken, dto.sessionId); }
  @UseGuards(AuthGuard)
  @Post('logout') logout(@Req() request: { user: { userId: string; sessionId: string } }, @Headers('x-session-id') selected?: string) { return this.auth.logout(request.user.userId, selected || request.user.sessionId); }
  @UseGuards(AuthGuard)
  @Post('logout-all') logoutAll(@Req() request: { user: { userId: string } }) { return this.auth.logoutAll(request.user.userId); }
}
