export interface GhUser { id: number; login: string; name: string | null; avatar_url: string; type: 'User' | 'Organization' | 'Bot' }
export interface GhInstallation {
  id: number;
  account: { id: number; login: string; avatar_url: string; type: 'User' | 'Organization' };
  permissions: Record<string, string>;
  suspended_at: string | null;
}
export interface GhRepo { id: number; full_name: string; private: boolean; default_branch?: string }
export interface GhPull {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  draft?: boolean;
  merged_at: string | null;
  user: { login: string } | null;
  head: { sha: string; ref: string; repo: { id: number } | null };
  base: { sha: string; ref: string; repo: { id: number } };
  additions?: number;
  deletions?: number;
  changed_files?: number;
  created_at: string;
  updated_at: string;
}
export interface GhPullFile {
  filename: string;
  previous_filename?: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  /** Absent for binary files and very large diffs. */
  patch?: string;
}
export interface GhReviewComment { path: string; body: string; line: number; side: 'RIGHT'; start_line?: number; start_side?: 'RIGHT' }
export interface GhTreeEntry { path: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number; mode: string }
