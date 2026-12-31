import Fastify from 'fastify';

/**
 * A stand-in for an OpenAI-compatible model server. It is a handful of pattern
 * rules, not a language model. Its name says so wherever Patch shows a model.
 */
export const SIM_MODEL = 'patch-dev-simulator';
export const SIM_EMBEDDING = 'patch-dev-embedding';

interface Rule { re: RegExp; title: string; severity: string; category: string; description: string; explanation: string; fix?: (line: string) => string | null; specialist?: string }
const RULES: Rule[] = [
  {
    re: /query\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+)/, title: 'SQL query built from user input', severity: 'critical', category: 'security', specialist: 'security',
    description: 'A value is inserted into the SQL text, so a caller can change the query.', explanation: 'Passing `\' OR 1=1 --` as the value returns every row. Send the value as a query parameter.',
    fix: (l) => {
      const m = /^(.*query\()`([^`]*?)'?\$\{([^}]+)\}'?([^`]*)`(\).*)$/.exec(l);
      return m ? `${m[1]}'${m[2]}$1${m[4]}', [${m[3]}]${m[5]}` : null;
    },
  },
  { re: /<=\s*\w+\.length\b/, title: 'Loop reads past the end of the array', severity: 'high', category: 'bug', specialist: 'correctness', description: 'The last iteration uses an index equal to the length, which is undefined.', explanation: 'With one item the loop runs twice, and the second pass reads a property of undefined.', fix: (l) => l.replace(/<=(\s*\w+\.length)/, '<$1') },
  { re: /\beval\(/, title: 'Input is executed as code', severity: 'critical', category: 'security', specialist: 'security', description: 'eval runs whatever string it receives.', explanation: 'Anyone who controls the argument runs code on the server.' },
  { re: /catch\s*(\(\w*\))?\s*\{\s*\}/, title: 'Error is discarded', severity: 'medium', category: 'error-handling', specialist: 'reliability', description: 'The empty catch block hides every failure.', explanation: 'When the call fails, the caller continues as if it had worked.' },
];

const vector = (text: string) => {
  const v = new Array<number>(64).fill(0);
  for (const w of text.toLowerCase().match(/[a-z]{3,}/g) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 64]!++;
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};

export function modelSim() {
  const app = Fastify({ bodyLimit: 50e6 });
  const log: { kind: string; prompt: string; system: string }[] = [];
  app.get('/models', () => ({ data: [{ id: SIM_MODEL }, { id: SIM_EMBEDDING }] }));
  app.post('/embeddings', (req) => {
    const { input } = req.body as { input: string[] };
    return { data: input.map((t, index) => ({ index, embedding: vector(t) })), usage: { prompt_tokens: Math.ceil(input.join('').length / 4) } };
  });
  app.post('/chat/completions', async (req, reply) => {
    const { messages } = req.body as { messages: { role: string; content: string }[] };
    const system = messages[0]!.content, prompt = messages.at(-1)!.content;
    const kind = prompt.includes('Review the change above') ? 'review' : prompt.includes('"verdicts"') ? 'verify' : prompt.includes('"groups"') ? 'reconcile' : system.includes('plan code searches') ? 'plan' : system.includes('smallest correct edit') ? 'fix' : 'chat';
    log.push({ kind, prompt, system });
    const text = { review, verify, reconcile: () => '{"groups":[]}', plan, fix, chat }[kind](prompt);
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const part of text.match(/[\s\S]{1,40}/g) ?? []) {
      reply.raw.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      if (kind === 'chat') await new Promise((r) => setTimeout(r, 8));
    }
    reply.raw.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: Math.ceil(messages.reduce((n, m) => n + m.content.length, 0) / 4), completion_tokens: Math.ceil(text.length / 4) } })}\n\ndata: [DONE]\n\n`);
    return reply;
  });
  return { app, log, listen: async (port = 0) => (await app.listen({ port, host: '127.0.0.1' })) };
}

function review(prompt: string) {
  const findings: object[] = [];
  const focus = /Focus on (\w+):/.exec(prompt)?.[1];
  for (const m of prompt.matchAll(/label="changed file (.+?) \(\w+\)">\n([\s\S]*?)\n<\/data-/g)) {
    for (const row of m[2]!.split('\n')) {
      const line = /^\s*(\d+) \+ \| (.*)$/.exec(row);
      if (!line) continue;
      for (const r of RULES) {
        if (!r.re.test(line[2]!) || (focus && r.specialist !== focus)) continue;
        findings.push({ title: r.title, description: r.description, path: m[1], startLine: Number(line[1]), endLine: Number(line[1]), severity: r.severity, category: r.category, confidence: 0.92, explanation: r.explanation, evidence: line[2], suggestion: r.fix?.(line[2]!) ?? null });
      }
    }
    // Models do make things up. This keeps the validation stage honest in every simulated review.
    if (!focus) findings.push({ title: 'Possible null dereference in helper', description: 'Simulated hallucination.', path: m[1], startLine: 1, endLine: 1, severity: 'high', category: 'bug', confidence: 0.9, explanation: 'Quotes code that does not exist.', evidence: 'helper.value.missing()', suggestion: null });
  }
  return JSON.stringify({ summary: 'Simulated summary: this text comes from the local model simulator, not from an AI model.', findings });
}
const verify = (prompt: string) => JSON.stringify({ verdicts: [...prompt.matchAll(/^#(\d+) \S+ \[[^\]]+\] (.*)$/gm)].map((m) => ({ id: Number(m[1]), verdict: m[2]!.includes('discarded') ? 'rejected' : 'confirmed', reason: 'Simulated verdict.', confidence: 0.9 })) });
const plan = (prompt: string) => JSON.stringify({ queries: [(prompt.split('user: ').at(-1) ?? '').slice(0, 150)], paths: [] });
function fix(prompt: string) {
  const line = Number(/Lines (\d+)-/.exec(prompt)![1]);
  const code = new RegExp(`^\\s*${line}\\s*\\|? ?\\| (.*)$`, 'm').exec(prompt)?.[1] ?? '';
  return JSON.stringify({ possible: true, startLine: line, endLine: line, replacement: `${/^\s*/.exec(code)![0]}// Simulated fix\n${code}`, explanation: 'Simulated fix from the local model simulator.' });
}
function chat(prompt: string) {
  const question = prompt.split('Question: ').at(-1)!;
  const hit = /label="(\S+) lines (\d+)-(\d+)">\n(\d+) \| (.*)/.exec(prompt);
  if (!hit) return 'Simulated answer: no matching code was in the context.';
  const [, path, from, to, line, code] = hit;
  const base = `Simulated answer from the local model simulator. The closest match is \`${path}:${from}-${to}\`. A made-up citation looks like \`src/nowhere.ts:12\`.`;
  return /\b(change|fix|edit|rename|add)\b/i.test(question) ? `${base}\n\n\`\`\`patch-edit ${JSON.stringify({ path, startLine: Number(line), endLine: Number(line), explanation: 'Simulated edit: adds a comment above the line.' })}\n// Simulated edit\n${code}\n\`\`\`\n` : base;
}
