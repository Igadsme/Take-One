import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ProblemDetailsFilter } from './common/http-exception.filter';
import { loadConfig } from './config';
import { RedisIoAdapter } from './communication/redis.adapter';

async function bootstrap() {
  const config = loadConfig();
  const app = await NestFactory.create(AppModule, { cors: { origin: false }, bodyParser: true });
  app.use(helmet());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ProblemDetailsFilter());
  if(process.env.REDIS_URL){const adapter=new RedisIoAdapter(app);await adapter.connect(process.env.REDIS_URL);app.useWebSocketAdapter(adapter);}
  app.enableShutdownHooks();
  if (config.NODE_ENV !== 'production') {const doc=SwaggerModule.createDocument(app,new DocumentBuilder().setTitle('TAKE ONE API').setVersion('1').addBearerAuth().build()); SwaggerModule.setup('docs',app,doc);}
  await app.listen(config.PORT, '0.0.0.0');
}
bootstrap();
