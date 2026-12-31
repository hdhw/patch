import { RepoSettings } from '@patch/core';
import { and, type Db, eq, inArray, memberships, ne, notInArray, organizations, repoAccess, repositories, sql, users } from '@patch/db';
import { type GhInstallation, GitHubError, type UserToken } from '@patch/github';
import type { Services } from './services.ts';

type Account = GhInstallation['account'];

export async function upsertOrg(db: Db, i: { id: number; account: Account; permissions: Record<string, string>; suspended_at?: string | null }, installedBy?: number) {
  const values = {
    login: i.account.login, type: i.account.type, avatarUrl: i.account.avatar_url, installationId: i.id, permissions: i.permissions, githubSuspended: !!i.suspended_at,
    ...(installedBy === undefined ? {} : { installedByGithubId: installedBy }),
  };
  const [org] = await db.insert(organizations).values({ githubId: i.account.id, ...values }).onConflictDoUpdate({ target: organizations.githubId, set: values }).returning();
  return org!;
}

/** Returns the repositories that are new to Patch. */
export async function upsertRepos(db: Db, orgId: string, repos: { id: number; full_name: string; private: boolean; default_branch?: string }[]) {
  if (!repos.length) return [];
  const ids = repos.map((r) => r.id);
  // A transferred repository starts fresh, so its history stays with the previous owner's tenant and is deleted.
  await db.delete(repositories).where(and(inArray(repositories.githubId, ids), ne(repositories.orgId, orgId)));
  const known = new Set((await db.select({ g: repositories.githubId }).from(repositories).where(inArray(repositories.githubId, ids))).map((r) => r.g));
  await db.insert(repositories).values(repos.map((r) => ({
    orgId, githubId: r.id, fullName: r.full_name, private: r.private, settings: RepoSettings.parse({}), ...(r.default_branch ? { defaultBranch: r.default_branch } : {}),
  }))).onConflictDoUpdate({ target: repositories.githubId, set: { fullName: sql`excluded.full_name`, private: sql`excluded.private` } });
  return db.select().from(repositories).where(inArray(repositories.githubId, ids.filter((id) => !known.has(id))));
}

const tokenContext = (userId: string) => `user_token:${userId}`;
export const sealToken = (s: Services, userId: string, t: UserToken) => s.box.seal(JSON.stringify(t), tokenContext(userId));

/** Null when the user has revoked Patch's access or the token cannot be renewed. */
export async function userToken(s: Services, user: typeof users.$inferSelect): Promise<string | null> {
  if (!user.githubToken) return null;
  const t = JSON.parse(s.box.open(user.githubToken, tokenContext(user.id))) as UserToken;
  if (!t.expiresAt || t.expiresAt > Date.now() + 60_000) return t.accessToken;
  if (!t.refreshToken) return null;
  // GitHub refresh tokens work once, so parallel requests must not both use it.
  const lock = `patch:token-refresh:${user.id}`;
  if (!(await s.redis.set(lock, '1', 'EX', 20, 'NX'))) {
    await new Promise((r) => setTimeout(r, 1500));
    const [again] = await s.db.select().from(users).where(eq(users.id, user.id));
    return again?.githubToken && again.githubToken !== user.githubToken ? userToken(s, again) : null;
  }
  try {
    const fresh = await s.github.refreshUserToken(t.refreshToken);
    await s.db.update(users).set({ githubToken: sealToken(s, user.id, fresh) }).where(eq(users.id, user.id));
    return fresh.accessToken;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 401) return null;
    throw e;
  } finally {
    await s.redis.del(lock);
  }
}

/** The person who installed the app owns the organization in Patch, unless it already has an owner. */
export const claimOwnership = (db: Db, orgId: string, githubId: number) =>
  db.update(memberships).set({ role: 'owner' }).where(and(
    eq(memberships.orgId, orgId), sql`${memberships.userId} = (select id from users where github_id = ${githubId})`,
    sql`not exists (select 1 from memberships m where m.org_id = ${orgId} and m.role = 'owner' and not m.removed)`,
  ));

/** Copies what GitHub says the user can reach. Anything GitHub no longer lists is removed. Returns false if the grant is gone. */
export async function syncAccess(s: Services, user: typeof users.$inferSelect): Promise<boolean> {
  const token = await userToken(s, user);
  if (!token) return false;
  let access;
  try {
    access = await s.github.userAccess(token);
  } catch (e) {
    if (e instanceof GitHubError && e.status === 401) return false;
    throw e;
  }
  const added = await s.db.transaction(async (tx) => {
    const orgIds: string[] = [], githubIds: number[] = [];
    const fresh: { id: string }[] = [];
    for (const { installation, repos } of access) {
      const org = await upsertOrg(tx, installation);
      orgIds.push(org.id);
      fresh.push(...(await upsertRepos(tx, org.id, repos)));
      githubIds.push(...repos.map((r) => r.id));
      const owner = installation.account.id === user.githubId || org.installedByGithubId === user.githubId;
      await tx.insert(memberships).values({ orgId: org.id, userId: user.id, role: owner ? 'owner' : 'member' }).onConflictDoNothing();
      if (owner) await claimOwnership(tx, org.id, user.githubId);
    }
    await tx.delete(memberships).where(and(eq(memberships.userId, user.id), orgIds.length ? notInArray(memberships.orgId, orgIds) : undefined));
    await tx.delete(repoAccess).where(eq(repoAccess.userId, user.id));
    if (githubIds.length) await tx.execute(sql`insert into repo_access (user_id, repo_id) select ${user.id}, id from repositories where github_id in ${githubIds} on conflict do nothing`);
    await tx.update(users).set({ accessSyncedAt: new Date() }).where(eq(users.id, user.id));
    return fresh;
  });
  for (const r of added) await s.enqueueIndex(r.id);
  return true;
}
