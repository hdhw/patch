export const EFFORTS = ['instant', 'standard', 'deep', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const severityRank = (s: Severity) => SEVERITIES.indexOf(s);

export const CATEGORIES = [
  'bug', 'security', 'performance', 'concurrency', 'error-handling', 'api', 'architecture', 'maintainability', 'dependency', 'syntax',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const REVIEWERS = ['generalist', 'correctness', 'security', 'reliability', 'architecture', 'performance'] as const;
export type Reviewer = (typeof REVIEWERS)[number];

export interface EffortConfig {
  label: string;
  summary: string;
  /** Prompt tokens available to one model pass, before output. */
  contextBudget: number;
  /** Includes any reasoning tokens the model spends, so it is well above the size of the answer. */
  maxOutput: number;
  /** One model pass runs per entry. */
  reviewers: Reviewer[];
  related: { imports: boolean; importers: boolean; semantic: boolean; hops: number; maxFiles: number };
  semgrep: false | 'changed' | 'changed+related';
  dependencies: boolean;
  reconcile: boolean;
  verify: boolean;
  minConfidence: number;
}

export const EFFORT: Record<Effort, EffortConfig> = {
  instant: {
    label: 'Instant',
    summary: 'Changed files only. Obvious bugs and syntax errors.',
    contextBudget: 12_000,
    maxOutput: 16_000,
    reviewers: ['generalist'],
    related: { imports: false, importers: false, semantic: false, hops: 0, maxFiles: 0 },
    semgrep: false,
    dependencies: false,
    reconcile: false,
    verify: false,
    minConfidence: 0.7,
  },
  standard: {
    label: 'Standard',
    summary: 'Adds the files your change imports, dependency advisories and static analysis.',
    contextBudget: 40_000,
    maxOutput: 24_000,
    reviewers: ['generalist'],
    related: { imports: true, importers: false, semantic: false, hops: 1, maxFiles: 12 },
    semgrep: 'changed',
    dependencies: true,
    reconcile: false,
    verify: false,
    minConfidence: 0.6,
  },
  deep: {
    label: 'Deep',
    summary: 'Three specialist passes across callers and callees, then a pass that tries to refute each finding.',
    contextBudget: 100_000,
    maxOutput: 32_000,
    reviewers: ['correctness', 'security', 'architecture'],
    related: { imports: true, importers: true, semantic: true, hops: 1, maxFiles: 30 },
    semgrep: 'changed+related',
    dependencies: true,
    reconcile: false,
    verify: true,
    minConfidence: 0.5,
  },
  max: {
    label: 'Max',
    summary: 'Six independent reviewers over a wider context, merged, then checked again.',
    contextBudget: 160_000,
    maxOutput: 32_000,
    reviewers: ['correctness', 'security', 'reliability', 'architecture', 'performance', 'generalist'],
    related: { imports: true, importers: true, semantic: true, hops: 2, maxFiles: 60 },
    semgrep: 'changed+related',
    dependencies: true,
    reconcile: true,
    verify: true,
    minConfidence: 0.5,
  },
};
