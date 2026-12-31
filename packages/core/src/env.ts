import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PATCH_DEV_MODE: z.stringbool().default(false),
  APP_URL: z.url(),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  PATCH_ENCRYPTION_KEY: z.string().min(1),
  PATCH_ADMIN_GITHUB_IDS: z.string().default('').transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean).map(Number)),
  GITHUB_APP_ID: z.string().min(1),
  GITHUB_APP_SLUG: z.string().min(1),
  GITHUB_CLIENT_ID: z.string().min(1),
  GITHUB_CLIENT_SECRET: z.string().min(1),
  GITHUB_PRIVATE_KEY: z.string().min(1).transform((s) => (s.includes('BEGIN') ? s.replaceAll('\\n', '\n') : Buffer.from(s, 'base64').toString('utf8'))),
  GITHUB_WEBHOOK_SECRET: z.string().min(16),
  GITHUB_WEB_URL: z.url().default('https://github.com'),
  GITHUB_API_URL: z.url().default('https://api.github.com'),
  ANALYZER_URL: z.url().optional(),
  ANALYZER_TOKEN: z.string().min(16).optional(),
  OSV_URL: z.url().default('https://api.osv.dev'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_TEAM: z.string().optional(),
  STRIPE_PRICE_SCALE: z.string().optional(),
  STRIPE_API_URL: z.url().default('https://api.stripe.com'),
  API_PORT: z.coerce.number().default(4000),
  REVIEW_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(6),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
});
export type Env = z.infer<typeof Env>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // Compose passes unset variables as empty strings.
  const r = Env.safeParse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== '')));
  if (!r.success) throw new Error(`Invalid environment:\n${r.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  if (r.data.PATCH_DEV_MODE && r.data.NODE_ENV === 'production') throw new Error('PATCH_DEV_MODE cannot be combined with NODE_ENV=production');
  return r.data;
}
