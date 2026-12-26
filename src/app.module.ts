import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaService } from './prisma.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { SocialController } from './social/social.controller';
import { SocialService } from './social/social.service';
import { HealthController } from './health.controller';
import {AccountController} from './auth/account.controller';
import {AccountService} from './auth/account.service';
import {SafetyController} from './safety/safety.controller';
import {SafetyService} from './safety/safety.service';
import {MatchingController} from './matching/matching.controller';
import {MatchingService} from './matching/matching.service';
import {ChatController} from './communication/chat.controller';
import {ChatService} from './communication/chat.service';
import {ChatGateway} from './communication/chat.gateway';
import {ActivityController} from './activities/activity.controller';
import {ActivityService} from './activities/activity.service';
import {OperationsController} from './operations/operations.controller';
import {OperationsService} from './operations/operations.service';
import {MediaController} from './media/media.controller';
import {MediaService} from './media/media.service';
import {JobService} from './operations/job.service';
import {HttpThrottlerGuard} from './common/http-throttler.guard';
@Module({
 imports:[ThrottlerModule.forRoot([{ttl:60000,limit:120}])],
 controllers:[HealthController,AuthController,SocialController,AccountController,SafetyController,MatchingController,ChatController,ActivityController,OperationsController,MediaController],
 providers:[PrismaService,AuthService,AuthGuard,SocialService,AccountService,SafetyService,MatchingService,ChatService,ChatGateway,ActivityService,OperationsService,JobService,MediaService,{provide:APP_GUARD,useClass:HttpThrottlerGuard}]
})
export class AppModule {}
