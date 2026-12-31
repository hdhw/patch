import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { RepoSettings } from '@patch/core';
import { aiProviders, chunks, organizations, repoFiles, repositories } from '../src/index.ts';
import { testDb } from '../src/testing.ts';

let t: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => void (t = await testDb()));
afterAll(() => t.close());

it('stores vectors and finds identifiers by their parts', async () => {
  const [org] = await t.db.insert(organizations).values({ githubId: 1, login: 'acme', type: 'Organization' }).returning();
  const [repo] = await t.db.insert(repositories).values({ orgId: org!.id, githubId: 2, fullName: 'acme/a', private: true, settings: RepoSettings.parse({}) }).returning();
  const [file] = await t.db.insert(repoFiles).values({ repoId: repo!.id, path: 'a.ts', blobSha: 'x', bytes: 1, lines: 1 }).returning();
  await t.db.insert(chunks).values({ repoId: repo!.id, fileId: file!.id, startLine: 1, endLine: 1, content: 'function parseUserToken() {}', embedding: [0.1, 0.2, 0.3] });
  const [row] = await t.db.select().from(chunks).where(sql`${chunks.search} @@ websearch_to_tsquery('simple', 'token')`);
  expect(row!.embedding).toEqual([0.1, 0.2, 0.3]);
});

it('refuses private network access on an organization provider', async () => {
  const [org] = await t.db.insert(organizations).values({ githubId: 9, login: 'b', type: 'User' }).returning();
  await expect(t.db.insert(aiProviders).values({ orgId: org!.id, kind: 'ollama', name: 'x', baseUrl: 'http://10.0.0.1', allowPrivateNetwork: true })).rejects.toThrow();
});
