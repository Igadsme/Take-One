import { SocialService } from '../src/social/social.service';

describe('SocialService', () => {
  const prisma = {
    block: {count: jest.fn().mockResolvedValue(0)},
    user: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    friendship: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    duo: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    $transaction: jest.fn()
  } as any;
  beforeEach(() => jest.clearAllMocks());

  it('rejects self-friendship before touching persistence', async () => {
    await expect(new SocialService(prisma).sendFriendRequest('u1', 'u1')).rejects.toThrow('Cannot friend yourself');
    expect(prisma.friendship.create).not.toHaveBeenCalled();
  });

  it('does not expose private fields in a public profile', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u2', status: 'ACTIVE', email: 'private@example.test', username: 'private', displayName: 'Private', dateOfBirth: new Date('1990-01-01'), profile: { isIncognito: false, bio: 'hello', interests: ['music'], timezone: 'UTC', radiusKm: 10, visibility: 'friends_and_discovery' } });
    const result = await new SocialService(prisma).profileByUsername('u1', 'private');
    expect(result).not.toHaveProperty('email');
    expect(result).not.toHaveProperty('dateOfBirth');
    expect(result.profile).not.toHaveProperty('visibility');
  });
});
