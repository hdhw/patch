'use client';
import { type Role, roleAtLeast } from '@patch/core/shared';
import { createContext, type ReactNode, use } from 'react';
import type { Config, Me } from '@/lib/types';

const Session = createContext<{ me: Me; config: Config | null } | null>(null);
const OrgContext = createContext<Me['orgs'][number] | null>(null);
export const SessionProvider = ({ me, config, children }: { me: Me; config: Config | null; children: ReactNode }) => <Session value={{ me, config }}>{children}</Session>;
export const OrgProvider = ({ org, children }: { org: Me['orgs'][number]; children: ReactNode }) => <OrgContext value={org}>{children}</OrgContext>;
export const useSession = () => use(Session)!;
/** The organization in the URL. `can` hides controls; the API enforces the role. */
export function useOrg() {
  const org = use(OrgContext)!;
  return { ...org, can: (role: Role) => roleAtLeast(org.role, role), base: `/app/${org.login}`, api: `/api/orgs/${encodeURIComponent(org.login)}` };
}
