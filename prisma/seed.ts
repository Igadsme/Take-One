import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
const prisma = new PrismaClient();
async function main() {
  const passwordHash = await argon2.hash('LocalOnly-ChangeMe-123!', { type: argon2.argon2id });
  for (let i = 1; i <= 30; i++) {
    const email = `synthetic${i}@example.test`;
    await prisma.user.upsert({ where: { email }, update: {}, create: { email, username: `synthetic${i}`, displayName: `Synthetic User ${i}`, dateOfBirth: new Date('1990-01-01'), passwordHash, emailVerifiedAt: new Date(), profile: { create: { interests: ['coffee', 'music'] } } } });
  }
}
main().finally(() => prisma.$disconnect());
