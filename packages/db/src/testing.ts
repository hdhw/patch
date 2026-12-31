import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { type Db, migrationsFolder, schema } from './index.ts';

/** In-process Postgres with every migration applied. */
export async function testDb() {
  const client = await PGlite.create({ extensions: { vector } });
  await client.exec('create extension vector');
  const db = drizzle(client, { schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder });
  return { db: db as unknown as Db, close: () => client.close() };
}
