import { type ChatEvent, type ChatSource, REDACTED, redact } from '@patch/core';
import { and, chunks, conversations, desc, eq, fixes, inArray, messages, organizations, repoFiles, repositories } from '@patch/db';
import { z } from 'zod';
import { untrusted } from './prompts.ts';
import { approxTokens, type Hit, searchCode } from './retrieve.ts';
import type { Services } from './services.ts';

const CONTEXT_TOKENS = 24_000, HISTORY = 12;
const Plan = z.object({ queries: z.array(z.string().max(200)).max(5), paths: z.array(z.string().max(400)).max(5) });
const PLAN_WIRE = { type: 'object', additionalProperties: false, required: ['queries', 'paths'], properties: { queries: { type: 'array', items: { type: 'string' } }, paths: { type: 'array', items: { type: 'string' } } } };
const Edit = z.object({ path: z.string(), startLine: z.number().int().min(1), endLine: z.number().int().min(1), explanation: z.string().min(1).max(3000) });

const SYSTEM = `You answer questions about one code repository for the developers who work on it.

- Base every statement about the code on the excerpts provided. If they do not contain the answer, say what is missing and where you would look. Never invent files, functions or behavior.
- Cite the code as \`path:line\` or \`path:start-end\`, using the line numbers shown.
- Be direct and brief. Lead with the answer.
- [REDACTED] marks a credential removed before you saw the code.
- You cannot change anything yourself. When a code change is wanted, propose it as an edit block, which the developer can review, edit and approve:

\`\`\`patch-edit {"path": "src/file.ts", "startLine": 10, "endLine": 12, "explanation": "What this changes and why"}
replacement for exactly those lines
\`\`\`

Only edit lines you were shown. Use one block per location, and put nothing but the replacement code in it.`;

export async function answer(s: Services, p: { conversationId: string; content: string; signal: AbortSignal; emit: (e: ChatEvent) => void }) {
  const [row] = await s.db.select({ c: conversations, repo: repositories, org: organizations }).from(conversations).innerJoin(repositories, eq(conversations.repoId, repositories.id)).innerJoin(organizations, eq(repositories.orgId, organizations.id)).where(eq(conversations.id, p.conversationId));
  if (!row) throw new Error('Conversation not found');
  const { repo, org } = row;
  const history = (await s.db.select().from(messages).where(eq(messages.conversationId, p.conversationId)).orderBy(desc(messages.createdAt)).limit(HISTORY)).reverse();
  await s.db.insert(messages).values({ conversationId: p.conversationId, role: 'user', content: p.content });
  await s.db.update(conversations).set({ updatedAt: new Date(), ...(history.length ? {} : { title: p.content.replace(/\s+/g, ' ').slice(0, 80) }) }).where(eq(conversations.id, p.conversationId));

  const scope = { orgId: org.id, repoId: repo.id, purpose: 'chat' as const };
  const question = redact(p.content);
  const past = history.map((m) => ({ role: m.role, content: redact(m.content.replace(/\[\[fix:[\w-]+\]\]/g, '(proposed edit)')) }));
  const plan = await s.ai.json({ ...scope, label: 'chat:plan' }, {
    system: 'You plan code searches. Return JSON {"queries": [...], "paths": [...]}: up to five searches that would find the code needed to answer the last message, using likely identifiers and terms from the code, and any file paths the user named.',
    messages: [{ role: 'user', content: `Repository: ${repo.fullName}\nTop-level areas: ${(repo.profile?.areas ?? []).map((a) => a.path).join(', ')}\nLanguages: ${(repo.profile?.languages ?? []).slice(0, 5).map((l) => l.name).join(', ')}\n\n${past.slice(-4).map((m) => `${m.role}: ${m.content.slice(0, 600)}`).join('\n')}\nuser: ${question}` }],
    maxTokens: 4000, schema: PLAN_WIRE, signal: p.signal,
  }, Plan).then((r) => r.data, (e: unknown) => {
    if (p.signal.aborted) throw e;
    return { queries: [], paths: [] };
  });

  const hits = await gather(s, { orgId: org.id, repoId: repo.id }, [question, ...plan.queries], [...plan.paths, ...(question.match(/[\w@./-]+\.\w{1,6}\b/g) ?? [])]);
  const sources: ChatSource[] = hits.map(({ path, startLine, endLine, symbol, via }) => ({ path, startLine, endLine, symbol, via }));
  p.emit({ type: 'sources', sources });

  const u = untrusted();
  const excerpts = hits.map((h) => u.wrap(`${h.path} lines ${h.startLine}-${h.endLine}`, h.content.split('\n').map((l, i) => `${h.startLine + i} | ${l}`).join('\n')));
  const profile = repo.profile;
  const context = [
    u.rule, `Repository ${repo.fullName}, branch ${repo.defaultBranch} at ${repo.indexedSha?.slice(0, 7) ?? 'an unindexed commit'}.`,
    ...(profile ? [u.wrap('repository profile', `Most imported files: ${profile.keyFiles.slice(0, 10).map((k) => `${k.path} (${k.importedBy})`).join(', ')}\nEntry points: ${profile.entryPoints.join(', ')}\nDependencies: ${profile.dependencies.slice(0, 60).map((d) => d.name).join(', ')}\n${profile.conventions.join('\n')}`)] : []),
    ...(excerpts.length ? excerpts : ['No matching code was found in the index.']),
  ].join('\n\n');
  // Repository text goes in the last turn only, so the history the model sees stays what the two sides said.
  const { text, model } = await s.ai.text(scope, { system: SYSTEM, messages: [...past, { role: 'user', content: `${context}\n\nQuestion: ${question}` }], maxTokens: 16_000, signal: p.signal }, (t) => p.emit({ type: 'delta', text: t }));

  const { content, fixIds } = await extractEdits(s, { repo, installationId: org.installationId, conversationId: p.conversationId, text, hits });
  const checked = await checkCitations(s, repo.id, content);
  const [saved] = await s.db.insert(messages).values({ conversationId: p.conversationId, role: 'assistant', content: checked, sources, model }).returning();
  p.emit({ type: 'done', messageId: saved!.id, content: checked, fixIds });
}

async function gather(s: Services, scope: { orgId: string; repoId: string }, queries: string[], paths: string[]): Promise<Hit[]> {
  const found = await Promise.all(queries.map((q) => searchCode(s, scope, q, 8)));
  const named = paths.length ? await s.db.select({ id: repoFiles.id }).from(repoFiles).where(and(eq(repoFiles.repoId, scope.repoId), inArray(repoFiles.path, paths))) : [];
  const direct = named.length ? await s.db.select({ path: repoFiles.path, startLine: chunks.startLine, endLine: chunks.endLine, symbol: chunks.symbol, content: chunks.content }).from(chunks).innerJoin(repoFiles, eq(chunks.fileId, repoFiles.id)).where(inArray(repoFiles.id, named.map((n) => n.id))).orderBy(repoFiles.path, chunks.startLine).limit(30) : [];
  // Take turns between searches, so one broad query cannot fill the context alone.
  const queue: Hit[] = direct.map((d) => ({ ...d, via: 'text' }));
  for (let i = 0; i < 8; i++) for (const list of found) if (list[i]) queue.push(list[i]!);
  const out: Hit[] = [], seen = new Set<string>();
  let tokens = 0;
  for (const h of queue) {
    const key = `${h.path}:${h.startLine}`, cost = approxTokens(h.content) * 1.2;
    if (seen.has(key) || tokens + cost > CONTEXT_TOKENS) continue;
    seen.add(key);
    tokens += cost;
    out.push(h);
  }
  return out;
}

/** Turns edit blocks into stored proposals. Nothing is applied until a user approves one. */
async function extractEdits(s: Services, p: { repo: typeof repositories.$inferSelect; installationId: number | null; conversationId: string; text: string; hits: Hit[] }) {
  const fixIds: string[] = [];
  const parts = p.text.split(/^```patch-edit[ \t]*(\{.*\})[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m);
  let content = '';
  for (let i = 0; i < parts.length; i += 3) {
    content += parts[i];
    if (parts[i + 1] === undefined) break;
    const replacement = parts[i + 2]!.replace(/\n$/, '');
    const refuse = (why: string) => void (content += `\`\`\`\n${replacement}\n\`\`\`\n*Patch did not offer this edit for approval: ${why}.*\n`);
    let edit;
    try {
      edit = Edit.parse(JSON.parse(parts[i + 1]!));
    } catch {
      refuse('its location is malformed');
      continue;
    }
    const { path, startLine, endLine, explanation } = edit;
    if (endLine < startLine || !p.hits.some((h) => h.path === path && h.startLine <= startLine && h.endLine >= startLine)) {
      refuse('it changes code that was not looked at');
      continue;
    }
    const file = p.installationId && p.repo.indexedSha ? await s.repo(p.repo, p.installationId).file(path, p.repo.indexedSha) : null;
    const lines = file?.replaceAll('\r\n', '\n').split('\n');
    if (!lines || endLine > lines.length) {
      refuse('the file could not be read');
      continue;
    }
    const original = lines.slice(startLine - 1, endLine).join('\n');
    if (redact(original) !== original || replacement.includes(REDACTED)) {
      refuse('it touches a line with a credential');
      continue;
    }
    const [fix] = await s.db.insert(fixes).values({ repoId: p.repo.id, conversationId: p.conversationId, path, baseSha: p.repo.indexedSha!, startLine, endLine, original, replacement, explanation }).returning({ id: fixes.id });
    fixIds.push(fix!.id);
    content += `[[fix:${fix!.id}]]\n`;
  }
  return { content, fixIds };
}

const CITATION = /`([\w@./()[\]-]+\.\w+):(\d+)(?:-(\d+))?`/g;

/** Marks citations of files or lines that do not exist, so a reader is not sent looking for them. */
async function checkCitations(s: Services, repoId: string, text: string) {
  const paths = [...new Set([...text.matchAll(CITATION)].map((m) => m[1]!))];
  if (!paths.length) return text;
  const known = new Map((await s.db.select({ path: repoFiles.path, lines: repoFiles.lines }).from(repoFiles).where(and(eq(repoFiles.repoId, repoId), inArray(repoFiles.path, paths)))).map((f) => [f.path, f.lines]));
  return text.replace(CITATION, (all, path: string, from: string, to?: string) => (Number(to ?? from) <= (known.get(path) ?? 0) ? all : `${all.slice(0, -1)} (not found in the index)\``));
}
