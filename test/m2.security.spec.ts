import { randomBytes,randomUUID } from 'node:crypto';
import { emailSettings,openToken,sealToken } from '../src/auth/email-outbox';
import { atomic,visible,DB,ProfileUser } from '../src/common/policy';
import { PrismaService } from '../src/prisma.service';

describe('M2 security invariants',()=>{
 it('encrypts tokens with randomized authenticated ciphertext scoped to token ID',()=>{
  const token=randomBytes(32).toString('base64url'),key=randomBytes(32),id=randomUUID();
  const one=sealToken(token,id,key),two=sealToken(token,id,key);
  expect(one).not.toBe(two);expect(one).not.toContain(token);expect(openToken(one,id,key)).toBe(token);
  expect(()=>openToken(one,randomUUID(),key)).toThrow();expect(()=>openToken(one,id,randomBytes(32))).toThrow();
  const tampered=Buffer.from(one,'base64url');tampered[tampered.length-1]^=1;
  expect(()=>openToken(tampered.toString('base64url'),id,key)).toThrow();expect(()=>openToken('short',id,key)).toThrow();
 });
 it('requires valid provider configuration and permits only test loopback plaintext',()=>{
  const env={EMAIL_WEBHOOK_URL:'https://email.example.test/send',EMAIL_WEBHOOK_TOKEN:'long-enough-test-secret',EMAIL_OUTBOX_KEY:randomBytes(32).toString('base64')};
  expect(emailSettings({...env,NODE_ENV:'production'}).key.length).toBe(32);
  expect(()=>emailSettings({})).toThrow();expect(()=>emailSettings({...env,EMAIL_WEBHOOK_URL:'not a url'})).toThrow();
  expect(()=>emailSettings({...env,EMAIL_WEBHOOK_URL:'http://127.0.0.1/send',NODE_ENV:'production'})).toThrow();
  expect(emailSettings({...env,EMAIL_WEBHOOK_URL:'http://127.0.0.1/send',NODE_ENV:'test'}).url).toContain('127.0.0.1');
  expect(()=>emailSettings({...env,EMAIL_OUTBOX_KEY:'short'})).toThrow();
  expect(()=>emailSettings({...env,EMAIL_WEBHOOK_URL:'https://user:password@email.example.test/send'})).toThrow();
 });
 it('retries serialization conflicts, preserves errors and maps uniqueness conflict',async()=>{
  const mock={$transaction:jest.fn().mockRejectedValueOnce({code:'P2034'}).mockResolvedValueOnce('ok')};
  expect(await atomic(mock as unknown as PrismaService,async()=>1)).toBe('ok');expect(mock.$transaction).toHaveBeenCalledTimes(2);
  const duplicate={$transaction:jest.fn().mockRejectedValue({code:'P2002'})};
  await expect(atomic(duplicate as unknown as PrismaService,async()=>1)).rejects.toThrow('Concurrent or duplicate');
  const other={$transaction:jest.fn().mockRejectedValue(new Error('database unavailable'))};
  await expect(atomic(other as unknown as PrismaService,async()=>1)).rejects.toThrow('database unavailable');
 });
 it('profile visibility defaults closed and checks friendship/block and active status',async()=>{
  const db={block:{count:jest.fn().mockResolvedValue(0)},friendship:{findFirst:jest.fn().mockResolvedValue(null)}};
  const profile={id:'u',status:'ACTIVE',profile:{isIncognito:false,visibility:'friends'}} as ProfileUser;
  expect(await visible(db as unknown as DB,'v',profile)).toBe(false);
  db.friendship.findFirst.mockResolvedValue({id:'friend'});expect(await visible(db as unknown as DB,'v',profile)).toBe(true);
  db.block.count.mockResolvedValue(1);expect(await visible(db as unknown as DB,'v',profile)).toBe(false);
  expect(await visible(db as unknown as DB,'u',profile)).toBe(true);
  expect(await visible(db as unknown as DB,'u',{...profile,status:'SUSPENDED'})).toBe(false);
 });
});
