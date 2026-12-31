import { z } from 'zod';
import { CATEGORIES, EFFORTS, SEVERITIES } from './effort.ts';

export const ROLES = ['member', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleAtLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

export const REVIEW_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'superseded', 'skipped'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const FINDING_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];
export const PROVIDER_KINDS = ['openai', 'anthropic', 'gemini', 'ollama', 'custom'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export const ROUTE_PURPOSES = [...EFFORTS, 'chat', 'embedding'] as const;
export type RoutePurpose = (typeof ROUTE_PURPOSES)[number];

const effort = z.enum(EFFORTS);
const severity = z.enum(SEVERITIES);
const id = z.uuid();

export const RepoSettings = z.object({
  autoReview: z.boolean().default(true),
  reviewDrafts: z.boolean().default(false),
  effort: effort.default('standard'),
  minSeverity: severity.default('low'),
  excludedPaths: z.array(z.string().min(1).max(200)).max(100).default([]),
  instructions: z.string().max(4000).default(''),
});
export type RepoSettings = z.infer<typeof RepoSettings>;

export const UpdateRepo = z.object({
  enabled: z.boolean().optional(),
  settings: z.object({
    autoReview: z.boolean(), reviewDrafts: z.boolean(), effort, minSeverity: severity,
    excludedPaths: z.array(z.string().min(1).max(200)).max(100), instructions: z.string().max(4000),
  }).partial().optional(),
});
export const UpdateOrg = z.object({ retentionDays: z.number().int().min(7).max(3650).optional() });
export const UpdateMember = z.object({ userId: id, role: z.enum(ROLES) });
export const RemoveMember = z.object({ userId: id });
export const CreateReview = z.object({ effort: effort.optional() });
export const UpdateFinding = z.object({ status: z.enum(FINDING_STATUSES), note: z.string().max(500).optional() });
export const UpdateFix = z.object({ replacement: z.string().max(50_000), version: z.number().int() });
export const ApplyFix = z.object({ mode: z.enum(['suggestion', 'branch']), version: z.number().int() });
export const CreateConversation = z.object({ title: z.string().trim().min(1).max(120).optional() });
export const SendMessage = z.object({ content: z.string().trim().min(1).max(8000) });

// Update schemas are built from fields without defaults: zod applies a default even
// to a field that `.partial()` made optional, which would reset values on every PATCH.
const providerFields = z.object({
  name: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https?$/ }).max(300),
  apiKey: z.string().trim().min(1).max(500),
  /** Platform administrators only: permits private network addresses, for a self-hosted model. */
  allowPrivateNetwork: z.boolean(),
  maxConcurrency: z.number().int().min(1).max(200),
});
export const CreateProvider = providerFields.partial().required({ name: true }).extend({ kind: z.enum(PROVIDER_KINDS) });
export const UpdateProvider = providerFields.extend({ enabled: z.boolean() }).partial();

const price = z.number().min(0).max(10_000).nullable();
const modelFields = z.object({
  model: z.string().trim().min(1).max(120),
  contextWindow: z.number().int().min(1000).max(10_000_000).nullable(),
  /** Dollars per million tokens, entered by the administrator. Null means no cost estimate is shown. */
  inputPrice: price,
  /** For input tokens read from the prompt cache. Null charges them at the input price. */
  cachedPrice: price,
  outputPrice: price,
});
export const CreateModel = modelFields.partial().required({ model: true }).extend({ kind: z.enum(['chat', 'embedding']) });
export const UpdateModel = modelFields.extend({ enabled: z.boolean() }).partial();
export const PutRoute = z.object({
  purpose: z.enum(ROUTE_PURPOSES),
  modelIds: z.array(id).max(5),
  contextBudget: z.number().int().min(4000).max(1_000_000).nullable().default(null),
});

export const Checkout = z.object({ plan: z.enum(['team', 'scale']) });

export const PlatformSettings = z.object({
  rateLimits: z.object({
    apiPerMinute: z.number().int().min(10).max(100_000).default(300),
    authPerMinute: z.number().int().min(3).max(10_000).default(20),
    chatPerHour: z.number().int().min(1).max(100_000).default(60),
    manualReviewsPerHour: z.number().int().min(1).max(100_000).default(30),
  }).prefault({}),
  flags: z.object({
    signups: z.boolean().default(true),
    reviews: z.boolean().default(true),
    chat: z.boolean().default(true),
    fixes: z.boolean().default(true),
    /** Lets organizations without a provider use the platform's models, at the platform's cost. */
    sharedModels: z.boolean().default(false),
    osvLookups: z.boolean().default(true),
  }).prefault({}),
});
export type PlatformSettings = z.infer<typeof PlatformSettings>;
export const AdminUpdateUser = z.object({ isAdmin: z.boolean().optional(), suspended: z.boolean().optional() });
export const AdminUpdateOrg = z.object({ plan: z.enum(['free', 'team', 'scale']).optional(), suspended: z.boolean().optional() });

/** What a model must return for each finding. */
export const ModelFinding = z.object({
  title: z.string().trim().min(4).max(160),
  description: z.string().trim().min(1).max(1500),
  path: z.string().min(1).max(500),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  severity,
  category: z.enum(CATEGORIES).catch('bug'),
  confidence: z.number().min(0).max(1),
  explanation: z.string().trim().min(1).max(3000),
  evidence: z.string().min(1).max(2000),
  suggestion: z.string().max(8000).nullish().transform((v) => v ?? null),
});
export type ModelFinding = z.infer<typeof ModelFinding>;

/** Events on the chat stream. */
export type ChatEvent =
  | { type: 'sources'; sources: ChatSource[] }
  | { type: 'delta'; text: string }
  | { type: 'done'; messageId: string; content: string; fixIds: string[] }
  | { type: 'error'; message: string };
export interface ChatSource { path: string; startLine: number; endLine: number; symbol: string | null; via: 'symbol' | 'text' | 'semantic' }
