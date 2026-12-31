import { fileURLToPath } from 'node:url';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate as runMigrations } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as schema from './schema.ts';

export * from './schema.ts';
export { schema };
// The only package that depends on drizzle-orm, so there is one instance of it.
export { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, type SQL, sql } from 'drizzle-orm';
export type Db = PostgresJsDatabase<typeof schema>;
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

export function connect(url: string, max = 10) {
  const client = postgres(url, { max, onnotice: () => {} });
  return { db: drizzle(client, { schema, casing: 'snake_case' }) as Db, close: () => client.end({ timeout: 5 }) };
}

export async function migrate(url: string) {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    // Two containers starting together must not migrate at once.
    await client`select pg_advisory_lock(727274)`;
    await client`create extension if not exists vector`;
    await runMigrations(drizzle(client, { casing: 'snake_case' }), { migrationsFolder });
  } finally {
    await client.end();
  }
}
