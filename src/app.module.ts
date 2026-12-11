import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { HealthController } from './health.controller';

@Module({ controllers: [HealthController, AuthController], providers: [PrismaService, AuthService, AuthGuard] })
export class AppModule {}
