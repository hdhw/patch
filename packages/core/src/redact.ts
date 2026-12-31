export interface SecretMatch { kind: string; line: number }

const PATTERNS: [kind: string, re: RegExp][] = [
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{50,255})\b/g],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['OpenAI API key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{35}\b/g],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['Stripe secret key', /\b[sr]k_live_[A-Za-z0-9]{20,}\b/g],
  ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['Password in URL', /(?<=\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]{1,100}:)[^\s:/@$'"{}<>]{3,200}(?=@)/g],
];

export const REDACTED = '[REDACTED]';

/** Replaces credentials and keeps the line count, so line numbers stay valid. */
export function redact(text: string): string {
  for (const [, re] of PATTERNS) text = text.replace(re, (m) => REDACTED + '\n'.repeat(m.split('\n').length - 1));
  return text;
}

export function findSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const [kind, re] of PATTERNS)
    for (const m of text.matchAll(re)) out.push({ kind, line: text.slice(0, m.index).split('\n').length });
  return out;
}

/** A message that is safe to store and show: credentials removed, length bounded. */
export const safeError = (e: unknown) => redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
