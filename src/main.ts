import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import {Request,Response,NextFunction} from 'express';
import helmet from 'helmet';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/http-exception.filter';
import { runtimeConfig } from './runtime-config';
import { RuntimeState } from './runtime-state';
import { RedisIoAdapter } from './communication/redis.adapter';
import {openApi} from './openapi';

async function bootstrap() {
  const config = runtimeConfig();
  const app = await NestFactory.create(AppModule, { cors: { origin: false }, bodyParser: true, abortOnError:false });
  try{
   app.use(helmet());
   app.use((_req:Request,res:Response,next:NextFunction)=>{res.setHeader('X-Request-ID',randomUUID());res.setHeader('Cache-Control','no-store');next();});
   app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, validationError:{target:false,value:false} }));
   app.useGlobalFilters(new ProblemDetailsFilter());
   if(process.env.REDIS_URL){const adapter=new RedisIoAdapter(app);await adapter.connect(process.env.REDIS_URL);app.useWebSocketAdapter(adapter);app.get(RuntimeState).redisReady=()=>adapter.ready();}
   app.enableShutdownHooks();
   if (config.NODE_ENV !== 'production') SwaggerModule.setup('docs',app,openApi(app));
   await app.listen(config.PORT, '0.0.0.0');
  }catch(e){await app.close();throw e;}
}
void bootstrap().catch(()=>{console.error('TAKE ONE startup failed; check configuration and dependencies');process.exitCode=1;});
