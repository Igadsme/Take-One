import { Body, Controller, Headers, Post } from '@nestjs/common';
import { IsEmail, IsISO8601, IsOptional, IsString, MinLength } from 'class-validator';
import { AuthService } from './auth.service';

class RegisterDto { @IsEmail() email!: string; @IsString() @MinLength(3) username!: string; @IsString() @MinLength(1) displayName!: string; @IsString() @MinLength(12) password!: string; @IsISO8601() dateOfBirth!: string; }
class LoginDto { @IsEmail() email!: string; @IsString() password!: string; @IsOptional() @IsString() deviceName?: string; }
class RefreshDto { @IsString() refreshToken!: string; @IsString() sessionId!: string; }

@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Post('register') register(@Body() dto: RegisterDto) { return this.auth.register(dto); }
  @Post('login') login(@Body() dto: LoginDto) { return this.auth.login(dto.email, dto.password, dto.deviceName); }
  @Post('refresh') refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refreshToken, dto.sessionId); }
  @Post('logout') logout(@Headers('x-session-id') sessionId: string) { return this.auth.logout(sessionId); }
}
