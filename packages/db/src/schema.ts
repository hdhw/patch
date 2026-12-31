import type {
  Category, ChatSource, Effort, FindingStatus, PlanId, ProviderKind, RepoSettings, Reviewer, ReviewStatus, Role, RoutePurpose, Severity,
} from '@patch/core/shared';
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, customType, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid().primaryKey().defaultRandom();
const at = () => timestamp({ withTimezone: true });
const now = () => at().notNull().defaultNow();
const ghId = () => bigint({ mode: 'number' });

// No fixed dimension: it depends on the embedding model an administrator picks.
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector',
  toDriver: (v) => `[${v.join(',')}]`,
  fromDriver: (v) => JSON.parse(v) as number[],
});
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

export const users = pgTable('users', {
  id: id(),
  githubId: ghId().notNull().unique(),
  login: text().notNull(),
  name: text(),
  avatarUrl: text(),
  isAdmin: boolean().notNull().default(false),
  suspended: boolean().notNull().default(false),
  /** Sealed JSON: the user's GitHub token, refresh token and expiry. */
  githubToken: text(),
  accessSyncedAt: at(),
  createdAt: now(),
  lastSeenAt: now(),
});

export const sessions = pgTable('sessions', {
  tokenHash: text().primaryKey(),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  userAgent: text(),
  createdAt: now(),
  expiresAt: at().notNull(),
}, (t) => [index().on(t.userId)]);

export const organizations = pgTable('organizations', {
  id: id(),
  githubId: ghId().notNull().unique(),
  login: text().notNull(),
  type: text().$type<'User' | 'Organization'>().notNull(),
  avatarUrl: text(),
  /** Null after the app is uninstalled. */
  installationId: ghId().unique(),
  /** Sender of the signed installation event. This person becomes the owner in Patch. */
  installedByGithubId: ghId(),
  permissions: jsonb().$type<Record<string, string>>().notNull().default({}),
  /** Paused from the GitHub side. */
  githubSuspended: boolean().notNull().default(false),
  /** Blocked by a platform administrator. */
  suspended: boolean().notNull().default(false),
  plan: text().$type<PlanId>().notNull().default('free'),
  stripeCustomerId: text().unique(),
  stripeSubscriptionId: text(),
  subscriptionStatus: text(),
  /** Null uses the plan's retention. */
  retentionDays: integer(),
  createdAt: now(),
});

export const memberships = pgTable('memberships', {
  orgId: uuid().notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text().$type<Role>().notNull().default('member'),
  /** Removed by an admin. Kept so the next GitHub sync does not add the user back. */
  removed: boolean().notNull().default(false),
  createdAt: now(),
}, (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index().on(t.userId)]);

export const repositories = pgTable('repositories', {
  id: id(),
  orgId: uuid().notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  githubId: ghId().notNull().unique(),
  fullName: text().notNull(),
  private: boolean().notNull(),
  defaultBranch: text().notNull().default('main'),
  /** False when an admin disconnects it in Patch or GitHub withdraws access. */
  enabled: boolean().notNull().default(true),
  settings: jsonb().$type<RepoSettings>().notNull(),
  indexStatus: text().$type<'none' | 'queued' | 'running' | 'ready' | 'failed'>().notNull().default('none'),
  indexedSha: text(),
  indexedAt: at(),
  indexError: text(),
  indexStats: jsonb().$type<IndexStats>(),
  profile: jsonb().$type<RepoProfile>(),
  createdAt: now(),
}, (t) => [index().on(t.orgId)]);

export interface IndexStats { files: number; reindexed: number; skipped: number; symbols: number; chunks: number; embedded: number; durationMs: number; truncated: boolean }
export interface RepoProfile {
  languages: { name: string; files: number; bytes: number }[];
  dependencies: { ecosystem: string; name: string; version: string; dev: boolean; manifest: string }[];
  conventions: string[];
  areas: { path: string; files: number; symbols: number }[];
  keyFiles: { path: string; importedBy: number }[];
  entryPoints: string[];
}

export const repoAccess = pgTable('repo_access', {
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.userId, t.repoId] }), index().on(t.repoId)]);

export const pullRequests = pgTable('pull_requests', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  number: integer().notNull(),
  title: text().notNull(),
  author: text().notNull(),
  state: text().$type<'open' | 'closed' | 'merged'>().notNull(),
  draft: boolean().notNull().default(false),
  headSha: text().notNull(),
  headRef: text().notNull(),
  baseRef: text().notNull(),
  fromFork: boolean().notNull().default(false),
  additions: integer(),
  deletions: integer(),
  changedFiles: integer(),
  openedAt: at().notNull(),
  updatedAt: at().notNull(),
}, (t) => [unique().on(t.repoId, t.number), index().on(t.repoId, t.updatedAt)]);

export const webhookDeliveries = pgTable('webhook_deliveries', {
  /** GitHub's delivery ID, or the Stripe event ID. The primary key removes duplicates. */
  id: text().primaryKey(),
  source: text().$type<'github' | 'stripe'>().notNull(),
  event: text().notNull(),
  payload: jsonb().$type<Record<string, unknown>>(),
  status: text().$type<'received' | 'processed' | 'ignored' | 'failed'>().notNull().default('received'),
  error: text(),
  receivedAt: now(),
  processedAt: at(),
}, (t) => [index().on(t.status, t.receivedAt)]);

export interface ReviewStats {
  filesReviewed: number;
  filesSkipped: string[];
  contextFiles: string[];
  passes: number;
  proposed: number;
  dropped: { title: string; path: string; reason: string }[];
  staticFindings: number;
  notes: string[];
}

export const reviews = pgTable('reviews', {
  id: id(),
  orgId: uuid().notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  pullId: uuid().notNull().references(() => pullRequests.id, { onDelete: 'cascade' }),
  headSha: text().notNull(),
  /** Tip of the base branch when the review ran, so the diff can still be shown after a merge. */
  baseSha: text(),
  effort: text().$type<Effort>().notNull(),
  trigger: text().$type<'webhook' | 'manual'>().notNull(),
  requestedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  status: text().$type<ReviewStatus>().notNull().default('queued'),
  stage: text(),
  summary: text(),
  error: text(),
  stats: jsonb().$type<ReviewStats>(),
  githubReviewId: ghId(),
  githubUrl: text(),
  createdAt: now(),
  startedAt: at(),
  finishedAt: at(),
}, (t) => [
  index().on(t.orgId, t.createdAt), index().on(t.repoId, t.createdAt), index().on(t.pullId), index().on(t.status),
  // One automatic review per commit, however many events arrive for it.
  uniqueIndex('reviews_one_auto_per_sha').on(t.pullId, t.headSha).where(sql`${t.trigger} = 'webhook'`),
]);

/** One row per review created. Outlives the review, so deleting a repository does not reset the monthly quota. */
export const reviewLedger = pgTable('review_ledger', {
  reviewId: uuid().primaryKey(),
  orgId: uuid().notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  createdAt: now(),
}, (t) => [index().on(t.orgId, t.createdAt)]);

export const findings = pgTable('findings', {
  id: id(),
  reviewId: uuid().notNull().references(() => reviews.id, { onDelete: 'cascade' }),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  /** Stable across commits, so a finding is commented on once per pull request. */
  fingerprint: text().notNull(),
  title: text().notNull(),
  description: text().notNull(),
  explanation: text().notNull(),
  path: text().notNull(),
  startLine: integer().notNull(),
  endLine: integer().notNull(),
  severity: text().$type<Severity>().notNull(),
  category: text().$type<Category>().notNull(),
  confidence: doublePrecision().notNull(),
  evidence: text().notNull(),
  original: text().notNull(),
  suggestion: text(),
  source: text().$type<'ai' | 'semgrep' | 'syntax' | 'secrets' | 'dependencies'>().notNull(),
  reviewer: text().$type<Reviewer>(),
  verification: text(),
  repeated: boolean().notNull().default(false),
  commented: boolean().notNull().default(false),
  status: text().$type<FindingStatus>().notNull().default('open'),
  statusNote: text(),
  statusBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  createdAt: now(),
}, (t) => [
  index().on(t.reviewId), index().on(t.repoId, t.status, t.severity), index().on(t.repoId, t.fingerprint),
  check('findings_confidence', sql`${t.confidence} between 0 and 1`),
]);

/** One row per model request. Token columns are null when the provider did not report them. */
export const aiCalls = pgTable('ai_calls', {
  id: id(),
  orgId: uuid().references(() => organizations.id, { onDelete: 'cascade' }),
  repoId: uuid().references(() => repositories.id, { onDelete: 'set null' }),
  // Kept when the review is deleted, so usage totals stay right. A row holds no code.
  reviewId: uuid().references(() => reviews.id, { onDelete: 'set null' }),
  purpose: text().notNull(),
  providerName: text().notNull(),
  model: text().notNull(),
  inputTokens: integer(),
  /** Part of `inputTokens` served from the provider's prompt cache. */
  cachedTokens: integer(),
  outputTokens: integer(),
  durationMs: integer().notNull(),
  /** Dollars. Estimated from the prices an administrator entered; null without them. */
  estimatedCost: doublePrecision(),
  ok: boolean().notNull(),
  error: text(),
  createdAt: now(),
}, (t) => [index().on(t.orgId, t.createdAt), index().on(t.reviewId), index().on(t.createdAt)]);

export const fixes = pgTable('fixes', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  findingId: uuid().references(() => findings.id, { onDelete: 'cascade' }),
  conversationId: uuid().references(() => conversations.id, { onDelete: 'cascade' }),
  pullId: uuid().references(() => pullRequests.id, { onDelete: 'cascade' }),
  path: text().notNull(),
  baseSha: text().notNull(),
  startLine: integer().notNull(),
  endLine: integer().notNull(),
  original: text().notNull(),
  replacement: text().notNull(),
  explanation: text().notNull(),
  /** Bumped on every edit. Approval names a version, so nobody approves text they have not seen. */
  version: integer().notNull().default(1),
  status: text().$type<'proposed' | 'applying' | 'applied' | 'rejected' | 'failed'>().notNull().default('proposed'),
  mode: text().$type<'suggestion' | 'branch'>(),
  approvedBy: uuid().references(() => users.id, { onDelete: 'set null' }),
  branch: text(),
  resultUrl: text(),
  error: text(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [index().on(t.repoId), uniqueIndex('fixes_one_per_finding').on(t.findingId)]);

export const repoFiles = pgTable('repo_files', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  path: text().notNull(),
  /** Git blob hash. Unchanged hash means the file is not processed again. */
  blobSha: text().notNull(),
  language: text(),
  bytes: integer().notNull(),
  lines: integer().notNull(),
}, (t) => [unique().on(t.repoId, t.path)]);

export const symbols = pgTable('symbols', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  fileId: uuid().notNull().references(() => repoFiles.id, { onDelete: 'cascade' }),
  name: text().notNull(),
  kind: text().$type<'function' | 'class' | 'method' | 'interface' | 'type'>().notNull(),
  parent: text(),
  signature: text().notNull(),
  startLine: integer().notNull(),
  endLine: integer().notNull(),
}, (t) => [index().on(t.repoId, t.name), index().on(t.fileId), index('symbols_name_lower').on(t.repoId, sql`lower(${t.name}) text_pattern_ops`)]);

/** An import. `toPath` is null for packages outside the repository. */
export const fileEdges = pgTable('file_edges', {
  fileId: uuid().notNull().references(() => repoFiles.id, { onDelete: 'cascade' }),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  specifier: text().notNull(),
  toPath: text(),
}, (t) => [primaryKey({ columns: [t.fileId, t.specifier] }), index().on(t.repoId, t.toPath)]);

export const chunks = pgTable('chunks', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  fileId: uuid().notNull().references(() => repoFiles.id, { onDelete: 'cascade' }),
  startLine: integer().notNull(),
  endLine: integer().notNull(),
  symbol: text(),
  content: text().notNull(),
  // 'simple' keeps identifiers intact; the extra pass splits camelCase and snake_case.
  search: tsvector().generatedAlwaysAs(
    sql`to_tsvector('simple', content || ' ' || regexp_replace(regexp_replace(content, '([a-z0-9])([A-Z])', '\\1 \\2', 'g'), '_', ' ', 'g'))`,
  ),
  /** shortcut: searched without an index, add a per-dimension HNSW index once a repository passes ~50k chunks. */
  embedding: vector(),
  embeddingModel: text(),
}, (t) => [index().on(t.repoId), index().on(t.fileId), index().using('gin', t.search)]);

export const conversations = pgTable('conversations', {
  id: id(),
  repoId: uuid().notNull().references(() => repositories.id, { onDelete: 'cascade' }),
  userId: uuid().notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text().notNull(),
  createdAt: now(),
  updatedAt: now(),
}, (t) => [index().on(t.repoId, t.userId, t.updatedAt)]);

export const messages = pgTable('messages', {
  id: id(),
  conversationId: uuid().notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  role: text().$type<'user' | 'assistant'>().notNull(),
  content: text().notNull(),
  sources: jsonb().$type<ChatSource[]>().notNull().default([]),
  model: text(),
  createdAt: now(),
}, (t) => [index().on(t.conversationId, t.createdAt)]);

export const aiProviders = pgTable('ai_providers', {
  id: id(),
  /** Null for providers that belong to the platform. */
  orgId: uuid().references(() => organizations.id, { onDelete: 'cascade' }),
  kind: text().$type<ProviderKind>().notNull(),
  name: text().notNull(),
  baseUrl: text().notNull(),
  apiKey: text(),
  /** Last four characters, for display. */
  keyHint: text(),
  allowPrivateNetwork: boolean().notNull().default(false),
  maxConcurrency: integer().notNull().default(8),
  enabled: boolean().notNull().default(true),
  createdAt: now(),
}, (t) => [
  index().on(t.orgId),
  check('private_network_platform_only', sql`${t.orgId} is null or not ${t.allowPrivateNetwork}`),
]);

export const aiModels = pgTable('ai_models', {
  id: id(),
  providerId: uuid().notNull().references(() => aiProviders.id, { onDelete: 'cascade' }),
  model: text().notNull(),
  kind: text().$type<'chat' | 'embedding'>().notNull(),
  contextWindow: integer(),
  inputPrice: doublePrecision(),
  cachedPrice: doublePrecision(),
  outputPrice: doublePrecision(),
  enabled: boolean().notNull().default(true),
}, (t) => [unique().on(t.providerId, t.model)]);

export const modelRoutes = pgTable('model_routes', {
  id: id(),
  orgId: uuid().references(() => organizations.id, { onDelete: 'cascade' }),
  purpose: text().$type<RoutePurpose>().notNull(),
  /** Tried in order. Later entries are fallbacks. */
  modelIds: uuid().array().notNull(),
  contextBudget: integer(),
}, (t) => [unique('model_routes_scope').on(t.orgId, t.purpose).nullsNotDistinct()]);

export const settings = pgTable('settings', { key: text().primaryKey(), value: jsonb().notNull(), updatedAt: now() });

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  orgId: uuid().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid().references(() => users.id, { onDelete: 'set null' }),
  /** Kept as text so the entry still reads correctly after the user is gone. */
  actor: text().notNull(),
  action: text().notNull(),
  target: text(),
  detail: jsonb().$type<Record<string, unknown>>(),
  ip: text(),
  createdAt: now(),
}, (t) => [index().on(t.orgId, t.createdAt), index().on(t.createdAt)]);

export const healthChecks = pgTable('health_checks', {
  component: text().notNull(),
  checkedAt: now(),
  ok: boolean().notNull(),
  latencyMs: integer(),
}, (t) => [primaryKey({ columns: [t.component, t.checkedAt] })]);
