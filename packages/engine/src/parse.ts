import { fileURLToPath } from 'node:url';
import { Language as Grammar, type Node, Parser } from 'web-tree-sitter';
import { type Language, languageOf } from './languages.ts';

export interface CodeSymbol {
  name: string;
  kind: 'function' | 'class' | 'method' | 'interface' | 'type';
  parent: string | null;
  signature: string;
  startLine: number;
  endLine: number;
}
export interface Analysis { language: Language | null; symbols: CodeSymbol[]; imports: string[]; errorLines: number[] }

// Grammars are WebAssembly, so parsing hostile input stays inside a sandboxed memory.
const grammars = new Map<string, Promise<Grammar>>();
let ready: Promise<void> | undefined;
async function parserFor(grammar: string) {
  await (ready ??= Parser.init());
  if (!grammars.has(grammar)) grammars.set(grammar, Grammar.load(fileURLToPath(import.meta.resolve(`tree-sitter-wasms/out/tree-sitter-${grammar}.wasm`))));
  const parser = new Parser();
  parser.setLanguage(await grammars.get(grammar)!);
  return parser;
}

const NAME_TYPES = new Set(['identifier', 'type_identifier', 'simple_identifier', 'field_identifier', 'constant', 'name', 'qualified_identifier']);

function nameOf(node: Node): string | null {
  const direct = node.childForFieldName('name');
  if (direct) return direct.text;
  // C and C++ nest the name inside declarators.
  for (let d = node.childForFieldName('declarator'); d; d = d.childForFieldName('declarator')) if (NAME_TYPES.has(d.type)) return d.text;
  return node.namedChildren.find((c) => c && NAME_TYPES.has(c.type))?.text ?? null;
}

const PARSE_BUDGET_MS = 3000;

export async function analyze(path: string, content: string): Promise<Analysis> {
  const language = languageOf(path);
  const out: Analysis = { language, symbols: [], imports: [], errorLines: [] };
  if (!language?.grammar) return out;
  const parser = await parserFor(language.grammar);
  const deadline = Date.now() + PARSE_BUDGET_MS;
  const tree = parser.parse(content, null, { progressCallback: () => Date.now() > deadline });
  try {
    if (!tree) return out;
    const lines = content.split('\n');
    const imports = new Set<string>();
    const stack: { node: Node; parent: string | null; inClass: boolean }[] = [{ node: tree.rootNode, parent: null, inClass: false }];
    while (stack.length) {
      let { node, parent, inClass } = stack.pop()!;
      if (node.isError || node.isMissing) out.errorLines.push(node.startPosition.row + 1);
      const importPattern = language.imports?.[node.type];
      const specifier = importPattern && node.text.length < 5000 ? importPattern.exec(node.text)?.[1] : undefined;
      if (specifier) imports.add(specifier.trim());

      let kind = language.symbols?.[node.type], named = node;
      // const f = () => {} and const f = function () {}
      if (node.type === 'variable_declarator' && /^(arrow_function|function|function_expression)$/.test(node.childForFieldName('value')?.type ?? '')) {
        kind = 'function';
        named = node;
      }
      const name = kind && nameOf(named);
      if (kind && name) {
        if (kind === 'function' && inClass) kind = 'method';
        const startLine = node.startPosition.row + 1;
        out.symbols.push({ name, kind, parent, signature: lines[startLine - 1]!.trim().slice(0, 200), startLine, endLine: node.endPosition.row + 1 });
        parent = parent ? `${parent}.${name}` : name;
        inClass = kind === 'class' || kind === 'interface';
      } else if (node.type === 'impl_item') {
        parent = node.childForFieldName('type')?.text ?? parent;
        inClass = true;
      }
      for (let i = node.namedChildCount - 1; i >= 0; i--) {
        const child = node.namedChild(i);
        if (child) stack.push({ node: child, parent, inClass });
      }
      // A missing token is unnamed, so the walk above does not reach it.
      if (node.hasError) for (const c of node.children) if (c?.isMissing && !c.isNamed) out.errorLines.push(c.startPosition.row + 1);
    }
    out.imports = [...imports];
    out.symbols.sort((a, b) => a.startLine - b.startLine);
    out.errorLines = [...new Set(out.errorLines)].sort((a, b) => a - b);
    return out;
  } finally {
    tree?.delete();
    parser.delete();
  }
}

/** Splits a file into searchable pieces that start at symbol boundaries where possible. */
export function chunkFile(content: string, symbols: CodeSymbol[]) {
  const lines = content.split('\n');
  const starts = new Map(symbols.map((s) => [s.startLine, s]));
  const chunks: { startLine: number; endLine: number; symbol: string | null; content: string }[] = [];
  let from = 1;
  const push = (to: number) => {
    const text = lines.slice(from - 1, to).join('\n').slice(0, 12_000);
    const first = symbols.find((s) => s.startLine >= from && s.startLine <= to);
    if (text.trim()) chunks.push({ startLine: from, endLine: to, symbol: first ? (first.parent ? `${first.parent}.${first.name}` : first.name) : null, content: text });
    from = to + 1;
  };
  for (let line = 1; line <= lines.length; line++) {
    const size = line - from;
    if ((starts.has(line) && size >= 15) || size >= 80) push(line - 1);
  }
  push(lines.length);
  return chunks;
}
