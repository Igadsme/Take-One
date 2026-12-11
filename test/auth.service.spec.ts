jest.mock('jose', () => ({ SignJWT: class {}, jwtVerify: jest.fn() }));
import { AuthService } from '../src/auth/auth.service';

describe('AuthService', () => {
  const prisma = {
    user: { findFirst: jest.fn(), create: jest.fn(), findUnique: jest.fn() },
    session: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() }
  } as any;

  beforeEach(() => jest.clearAllMocks());

  it('rejects registrations for users under 18', async () => {
    const service = new AuthService(prisma);
    await expect(service.register({ email: 'young@example.test', username: 'young', displayName: 'Young', password: 'long-password', dateOfBirth: '2015-01-01' })).rejects.toThrow('18 or older');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('rejects duplicate email or username before hashing or writing', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'existing' });
    const service = new AuthService(prisma);
    await expect(service.register({ email: 'existing@example.test', username: 'existing', displayName: 'Existing', password: 'long-password', dateOfBirth: '1990-01-01' })).rejects.toThrow('already in use');
    expect(prisma.user.create).not.toHaveBeenCalled();
  });
});
