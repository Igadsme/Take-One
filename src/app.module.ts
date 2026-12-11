import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { SocialController } from './social/social.controller';
import { SocialService } from './social/social.service';
import { HealthController } from './health.controller';

@Module({ controllers: [HealthController, AuthController, SocialController], providers: [PrismaService, AuthService, AuthGuard, SocialService] })
export class AppModule {}
