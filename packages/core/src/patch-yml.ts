import picomatch from 'picomatch';
import { parse } from 'yaml';
import { z } from 'zod';
import type { RepoSettings } from './contracts.ts';
import { EFFORTS, SEVERITIES } from './effort.ts';

export const PatchYml = z.strictObject({
  version: z.literal(1).default(1),
  review: z.strictObject({
    auto: z.boolean().optional(),
    drafts: z.boolean().optional(),
    effort: z.enum(EFFORTS).optional(),
    min_severity: z.enum(SEVERITIES).optional(),
    max_comments: z.number().int().min(1).max(100).optional(),
  }).default({}),
  exclude: z.array(z.string().min(1).max(200)).max(200).default([]),
  instructions: z.string().max(4000).optional(),
});
export type PatchYml = z.infer<typeof PatchYml>;

export interface EffectiveSettings extends RepoSettings { maxComments: number }

/** File settings win over dashboard settings. An invalid file is reported and ignored, never half-applied. */
export function mergeSettings(base: RepoSettings, source: string | null): { settings: EffectiveSettings; error: string | null } {
  const fallback = { ...base, maxComments: 25 };
  if (source === null) return { settings: fallback, error: null };
  let raw: unknown;
  try {
    raw = parse(source, { maxAliasCount: 0 }) ?? {};
  } catch (e) {
    return { settings: fallback, error: `.patch.yml is not valid YAML: ${(e as Error).message.split('\n')[0]}` };
  }
  const r = PatchYml.safeParse(raw);
  if (!r.success) {
    const i = r.error.issues[0]!;
    return { settings: fallback, error: `.patch.yml: ${i.path.join('.') || 'file'}: ${i.message}` };
  }
  const { review, exclude, instructions } = r.data;
  return {
    error: null,
    settings: {
      autoReview: review.auto ?? base.autoReview,
      reviewDrafts: review.drafts ?? base.reviewDrafts,
      effort: review.effort ?? base.effort,
      minSeverity: review.min_severity ?? base.minSeverity,
      maxComments: review.max_comments ?? fallback.maxComments,
      excludedPaths: [...base.excludedPaths, ...exclude],
      instructions: instructions ?? base.instructions,
    },
  };
}

const ALWAYS_EXCLUDED = [
  '**/node_modules/**', '**/vendor/**', '**/dist/**', '**/build/**', '**/.next/**', '**/*.min.{js,css}', '**/*.map', '**/*.snap',
  '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock', '**/bun.lock', '**/Cargo.lock', '**/poetry.lock', '**/uv.lock',
  '**/composer.lock', '**/Gemfile.lock', '**/go.sum',
];

export function pathFilter(excluded: string[]) {
  const match = picomatch([...ALWAYS_EXCLUDED, ...excluded], { dot: true });
  return (path: string) => !match(path);
}
