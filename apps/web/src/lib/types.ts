import type { Category, ChatSource, Effort, FindingStatus, PlanId, PlatformSettings, ProviderKind, RepoSettings, Reviewer, ReviewStatus, Role, RoutePurpose, Severity } from '@patch/core/shared';

// Shapes of the JSON the API returns. Dates are ISO strings.
export interface Config { devMode: boolean; signups: boolean; payments: boolean }
export interface Me {
  user: { id: string; login: string; name: string | null; avatarUrl: string | null; isAdmin: boolean };
  orgs: { login: string; type: string; avatarUrl: string | null; plan: PlanId; role: Role; connected: boolean; suspended: boolean }[];
}
export interface List<T> { items: T[]; hasMore: boolean }
export interface Org { login: string; type: string; avatarUrl: string | null; plan: PlanId; role: Role; retentionDays: number; planRetentionDays: number; hasModel: boolean; connected: boolean; githubSuspended: boolean; permissions: Record<string, string> | null; installationUrl: string | null }
export interface ReviewRow {
  id: string; status: ReviewStatus; stage: string | null; effort: Effort; trigger: 'webhook' | 'manual'; error: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null; headSha: string;
  repo: string; repoId: string; number: number; title: string; author: string; findings: number; critical: number;
}
export interface Quota { used: number; limit: number }
export interface Overview {
  repositories: { total: number; enabled: number; indexed: number }; days: { day: string; completed: number; failed: number }[]; completed: number; completedPrior: number; medianSeconds: number | null;
  openBySeverity: Partial<Record<Severity, number>>; outcomes: Partial<Record<FindingStatus, number>>;
  attention: { id: string; reviewId: string; title: string; severity: Severity; path: string; startLine: number; repo: string; number: number; createdAt: string }[]; recent: ReviewRow[]; quota: Quota;
}
export interface ModelUsage { provider: string; model: string; calls: number; failed: number; input: number; output: number; cached?: number; medianMs: number; cost: number | null; unpriced: number }
export interface Usage {
  days: { day: string; input: number; output: number }[]; byModel: ModelUsage[]; byEffort: { effort: Effort; reviews: number; seconds: number | null; tokens: number }[];
  sources: { source: Source; status: FindingStatus; n: number }[]; quota: Quota & { since: string };
}
export type Source = 'ai' | 'semgrep' | 'syntax' | 'secrets' | 'dependencies';
export type IndexStatus = 'none' | 'queued' | 'running' | 'ready' | 'failed';
export interface RepoRow { id: string; fullName: string; private: boolean; enabled: boolean; settings: RepoSettings; indexStatus: IndexStatus; indexedAt: string | null; language: string | null; openFindings: number; openPulls: number; lastReviewAt: string | null }
export interface IndexStats { files: number; reindexed: number; skipped: number; symbols: number; chunks: number; embedded: number; durationMs: number; truncated: boolean }
export interface Repo {
  id: string; org: string; role: Role; fullName: string; url: string; private: boolean; defaultBranch: string; enabled: boolean; settings: RepoSettings; config: { present: boolean; error: string | null; effective: RepoSettings & { maxComments: number } };
  indexStatus: IndexStatus; indexedSha: string | null; indexedAt: string | null; indexError: string | null; indexStats: IndexStats | null;
}
export interface Intelligence {
  fullName: string; indexStatus: IndexStatus; indexedSha: string | null; indexedAt: string | null; indexError: string | null; stats: IndexStats | null;
  profile: {
    languages: { name: string; files: number; bytes: number }[]; dependencies: { ecosystem: string; name: string; version: string; dev: boolean; manifest: string }[]; conventions: string[];
    areas: { path: string; files: number; symbols: number }[]; keyFiles: { path: string; importedBy: number }[]; entryPoints: string[];
  } | null;
  edges: { from: string; to: string }[]; symbols: { path: string; name: string; kind: string; parent: string | null; signature: string; startLine: number }[]; history: { path: string; total: number; open: number }[];
}
export interface Hit { path: string; startLine: number; endLine: number; symbol: string | null; content: string; via: 'symbol' | 'text' | 'semantic' }
export interface FileInfo { path: string; language: string | null; lines: number; bytes: number; url: string; symbols: { name: string; kind: string; parent: string | null; signature: string; startLine: number; endLine: number }[]; imports: { specifier: string; path: string | null }[]; importedBy: string[] }
export interface PullRow {
  id: string; repo: string; repoId: string; number: number; title: string; author: string; state: 'open' | 'closed' | 'merged'; draft: boolean; headRef: string; baseRef: string; additions: number | null; deletions: number | null; changedFiles: number | null; updatedAt: string; url: string;
  reviewId: string | null; reviewStatus: ReviewStatus | null; reviewStage: string | null; reviewError: string | null; reviewEffort: Effort | null; reviewCurrent: boolean | null; findings: number;
}
export interface Fix {
  id: string; repoId: string; findingId: string | null; conversationId: string | null; path: string; startLine: number; endLine: number; original: string; replacement: string; explanation: string; version: number;
  status: 'proposed' | 'applying' | 'applied' | 'rejected' | 'failed'; mode: 'suggestion' | 'branch' | null; branch: string | null; resultUrl: string | null; error: string | null; pullId: string | null;
}
export interface Finding {
  id: string; title: string; description: string; explanation: string; path: string; startLine: number; endLine: number; severity: Severity; category: Category; confidence: number; evidence: string; suggestion: string | null; source: Source; reviewer: Reviewer | null;
  verification: string | null; repeated: boolean; commented: boolean; status: FindingStatus; statusNote: string | null; fix: Fix | null;
}
export interface FindingRow { id: string; reviewId: string; title: string; description: string; severity: Severity; category: Category; source: Source; confidence: number; status: FindingStatus; path: string; startLine: number; createdAt: string; repo: string; number: number }
export interface Review {
  id: string; org: string; role: Role; repo: { id: string; fullName: string }; status: ReviewStatus; stage: string | null; effort: Effort; trigger: 'webhook' | 'manual'; requestedBy: string | null; summary: string | null; error: string | null; headSha: string; githubUrl: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null;
  stats: { filesReviewed: number; filesSkipped: string[]; contextFiles: string[]; passes: number; proposed: number; dropped: { title: string; path: string; reason: string }[]; staticFindings: number; notes: string[] } | null;
  pull: { id: string; number: number; title: string; author: string; state: string; headSha: string; headRef: string; baseRef: string; fromFork: boolean; url: string }; findings: Finding[];
  calls: { purpose: string; provider: string; model: string; inputTokens: number | null; cachedTokens: number | null; outputTokens: number | null; durationMs: number; estimatedCost: number | null; ok: boolean; error: string | null }[];
  history: { id: string; status: ReviewStatus; effort: Effort; headSha: string; createdAt: string }[];
}
export interface DiffFile { path: string; previousPath: string | null; status: string; additions: number; deletions: number; patch: string | null }
export interface Conversation { id: string; title: string; repoId: string; messages: { id: string; role: 'user' | 'assistant'; content: string; sources: ChatSource[]; model: string | null; createdAt: string }[]; fixes: Fix[] }
export interface AiModel { id: string; providerId: string; model: string; kind: 'chat' | 'embedding'; contextWindow: number | null; inputPrice: number | null; cachedPrice: number | null; outputPrice: number | null; enabled: boolean }
export interface AiProvider { id: string; kind: ProviderKind; name: string; baseUrl: string; hasKey: boolean; keyHint: string | null; allowPrivateNetwork: boolean; maxConcurrency: number; enabled: boolean; models: AiModel[] }
export interface AiConfig { providers: AiProvider[]; routes: { purpose: RoutePurpose; modelIds: string[]; contextBudget: number | null }[]; effective: { purpose: RoutePurpose; source: 'organization' | 'platform' | 'none'; models: string[]; contextBudget: number | null }[] | null }
export interface Member { userId: string; login: string; name: string | null; avatarUrl: string | null; role: Role; lastSeenAt: string }
export interface Audit { id: string; org?: string | null; actor: string; action: string; target: string | null; detail: Record<string, unknown> | null; ip?: string | null; createdAt: string }
export interface Component { component: string; ok: boolean; latencyMs: number | null; error?: string | null; history: { day: string; uptime: number | null }[] }
export interface Queue { name: string; waiting: number; active: number; delayed: number; completed: number; failed: number }
export interface Job { id: string; name: string; data: Record<string, string>; attempts: number; error: string | null; stack: string | null; queuedAt: string; startedAt: string | null; finishedAt: string | null }
export type { PlatformSettings };
export interface Status { checkedAt: string; components: Component[] }
