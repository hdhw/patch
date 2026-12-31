/** What each health check means to a reader. */
export const COMPONENT: Record<string, { name: string; about: string }> = {
  database: { name: 'Dashboard and API', about: 'Signing in, reading reviews and changing settings.' },
  redis: { name: 'Job queue', about: 'Accepting events and handing work to the review workers.' },
  worker: { name: 'Review workers', about: 'Indexing repositories and running reviews.' },
  github: { name: 'GitHub API', about: 'Reading pull requests and posting comments, measured from this server.' },
  analyzer: { name: 'Static analysis', about: 'Semgrep rules. Reviews still run without it.' },
};
