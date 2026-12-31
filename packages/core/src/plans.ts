import type { Effort } from './effort.ts';

export const PLAN_IDS = ['free', 'team', 'scale'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  name: string;
  /** US dollars per organization per month. Must match the Stripe price configured for the plan. */
  price: number;
  reviewsPerMonth: number;
  efforts: Effort[];
  retentionDays: number;
  description: string;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    name: 'Free', price: 0, reviewsPerMonth: 50, efforts: ['instant', 'standard'], retentionDays: 90,
    description: 'For personal projects and trying Patch on a real repository.',
  },
  team: {
    name: 'Team', price: 29, reviewsPerMonth: 500, efforts: ['instant', 'standard', 'deep', 'max'], retentionDays: 365,
    description: 'For teams that want every pull request reviewed.',
  },
  scale: {
    name: 'Scale', price: 99, reviewsPerMonth: 2500, efforts: ['instant', 'standard', 'deep', 'max'], retentionDays: 730,
    description: 'For organizations with many active repositories.',
  },
};
