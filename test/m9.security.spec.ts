import {randomBytes} from 'node:crypto';
import {runtimeConfig} from '../src/runtime-config';
import {pushSettings} from '../src/operations/push-config';
import {RuntimeState} from '../src/runtime-state';
import {HealthController} from '../src/health.controller';
import {PrismaService} from '../src/prisma.service';
import {ProblemDetailsFilter} from '../src/common/http-exception.filter';
import {ArgumentsHost, BadRequestException} from '@nestjs/common';
const base={DATABASE_URL:'postgresql://localhost/db',JWT_SECRET:randomBytes(32).toString('base64')};
describe('M9 production configuration and error security',()=>{
 it('rejects missing dependencies, weak secrets, insecure endpoints and authenticating URL credentials',()=>{
  const good={...base,NODE_ENV:'production',REDIS_URL:'rediss://private-redis:6379',S3_BUCKET:'private-bucket',S3_REGION:'us-east-1',EMAIL_WEBHOOK_URL:'https://email.example/send',EMAIL_WEBHOOK_TOKEN:'secure-test-example-token',EMAIL_OUTBOX_KEY:randomBytes(32).toString('base64'),PUSH_WEBHOOK_URL:'https://push.example/send',PUSH_WEBHOOK_TOKEN:'secure-test-example-token'};
  expect(runtimeConfig(good).NODE_ENV).toBe('production');
  expect(runtimeConfig(base).NODE_ENV).toBe('development');
  for(const patch of [{JWT_SECRET:'replace-with-at-least-32-random-characters'},{REDIS_URL:'http://localhost'},{S3_BUCKET:''},{S3_ENDPOINT:'http://storage.local'},{EMAIL_OUTBOX_KEY:''},{PUSH_WEBHOOK_URL:'https://user:pass@push.example'}])expect(()=>runtimeConfig({...good,...patch})).toThrow('Invalid production configuration');
  expect(()=>runtimeConfig({DATABASE_URL:'https://bad',JWT_SECRET:'short'})).toThrow('Invalid environment configuration');
  expect(()=>pushSettings({PUSH_WEBHOOK_URL:'http://not-loopback:80',PUSH_WEBHOOK_TOKEN:'strong-long-secret',NODE_ENV:'test'})).toThrow();
  expect(()=>pushSettings({PUSH_WEBHOOK_URL:'invalid',PUSH_WEBHOOK_TOKEN:'strong-long-secret'})).toThrow();
 });
 it('readiness fails closed when DB or configured Redis is unavailable',async()=>{
  const state=new RuntimeState(),query=jest.fn().mockResolvedValue([{ok:1}]);
  const health=new HealthController({$queryRaw:query} as unknown as PrismaService,state);
  expect(health.health()).toMatchObject({status:'ok'});expect(await health.ready()).toEqual({status:'ready'});
  state.redisReady=()=>false;await expect(health.ready()).rejects.toMatchObject({status:503});
  state.redisReady=()=>true;query.mockRejectedValue(new Error('sensitive database URL'));await expect(health.ready()).rejects.toMatchObject({status:503});
 });
 it('problem response never exposes internal errors or raw query strings',()=>{
  const response={status:jest.fn().mockReturnThis(),type:jest.fn().mockReturnThis(),json:jest.fn()};
  const host={switchToHttp:()=>({getResponse:()=>response,getRequest:()=>({url:'/path?secret=credential',path:'/path'})})} as unknown as ArgumentsHost;
  const filter=new ProblemDetailsFilter();filter.catch(new Error('postgresql://secret'),host);
  expect(response.status).toHaveBeenCalledWith(500);expect(response.json).toHaveBeenCalledWith(expect.objectContaining({instance:'/path',code:'INTERNAL_ERROR'}));expect(JSON.stringify(response.json.mock.calls)).not.toContain('secret');
  filter.catch(new BadRequestException('Invalid cursor'),host);expect(response.status).toHaveBeenCalledWith(400);
 });
});
