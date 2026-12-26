import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url().refine(v=>v.startsWith('postgresql://')||v.startsWith('postgres://'),'PostgreSQL URL required'), JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1).default('take-one-api'), JWT_AUDIENCE: z.string().min(1).default('take-one-mobile'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900), REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30)
});
export type AppConfig = z.infer<typeof schema>;
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid environment configuration: ${parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}
