import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from './prisma.service';
import {RuntimeState} from './runtime-state';
@SkipThrottle()
@Controller()
export class HealthController {
  constructor(private readonly prisma: PrismaService,private readonly state:RuntimeState) {}
  @Get('health') health() { return { status: 'ok', service: 'take-one-api' }; }
  @Get('ready') async ready() {
    try{
      await this.prisma.$queryRaw`SELECT 1`;
      if(!this.state.ready())throw new Error();
      return { status: 'ready' };
    }catch{throw new ServiceUnavailableException('Service not ready');}
  }
}
