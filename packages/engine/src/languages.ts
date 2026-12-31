type SymbolKind = 'function' | 'class' | 'method' | 'interface' | 'type';

export interface Language {
  name: string;
  /** Tree-sitter grammar. Absent for text formats that are only searched. */
  grammar?: string;
  /** The bundled grammar is reliable enough for a parse error to mean a real syntax error. */
  strict?: boolean;
  symbols?: Record<string, SymbolKind>;
  imports?: Record<string, RegExp>;
}

const JS_SYMBOLS: Record<string, SymbolKind> = {
  function_declaration: 'function', generator_function_declaration: 'function', class_declaration: 'class', abstract_class_declaration: 'class',
  method_definition: 'method', interface_declaration: 'interface', type_alias_declaration: 'type', enum_declaration: 'type',
};
const STRING = /['"`<]([^'"`<>\n]+)['"`>]/;
const JS_IMPORTS = { import_statement: STRING, export_statement: /\bfrom\s*['"]([^'"\n]+)['"]/, call_expression: /^(?:require|import)\(\s*['"]([^'"\n]+)['"]\s*\)$/ };

const L = {
  js: { name: 'JavaScript', grammar: 'javascript', strict: true, symbols: JS_SYMBOLS, imports: JS_IMPORTS },
  ts: { name: 'TypeScript', grammar: 'typescript', strict: true, symbols: JS_SYMBOLS, imports: JS_IMPORTS },
  tsx: { name: 'TypeScript', grammar: 'tsx', strict: true, symbols: JS_SYMBOLS, imports: JS_IMPORTS },
  py: {
    name: 'Python', grammar: 'python', strict: true, symbols: { function_definition: 'function', class_definition: 'class' },
    imports: { import_from_statement: /^from\s+([.\w]+)/, import_statement: /^import\s+([.\w]+)/ },
  },
  go: {
    name: 'Go', grammar: 'go', strict: true, symbols: { function_declaration: 'function', method_declaration: 'method', type_spec: 'type' },
    imports: { import_spec: STRING },
  },
  java: {
    name: 'Java', grammar: 'java', strict: true,
    symbols: { class_declaration: 'class', record_declaration: 'class', interface_declaration: 'interface', enum_declaration: 'type', method_declaration: 'method', constructor_declaration: 'method' },
    imports: { import_declaration: /^import\s+(?:static\s+)?([\w.]+)/ },
  },
  rust: {
    name: 'Rust', grammar: 'rust', strict: true,
    symbols: { function_item: 'function', struct_item: 'class', enum_item: 'type', trait_item: 'interface', type_item: 'type' },
    imports: { use_declaration: /^(?:pub(?:\([^)]*\))?\s+)?use\s+([\w:]+)/, mod_item: /^(?:pub(?:\([^)]*\))?\s+)?(mod\s+\w+)\s*;/ },
  },
  ruby: { name: 'Ruby', grammar: 'ruby', strict: true, symbols: { method: 'method', singleton_method: 'method', class: 'class', module: 'class' }, imports: { call: /^(require(?:_relative)?\s*\(?\s*['"][^'"\n]+)['"]/ } },
  php: {
    name: 'PHP', grammar: 'php', strict: true,
    symbols: { function_definition: 'function', method_declaration: 'method', class_declaration: 'class', interface_declaration: 'interface', trait_declaration: 'class' },
    imports: { namespace_use_clause: /^\\?([\w\\]+)/ },
  },
  c: { name: 'C', grammar: 'c', symbols: { function_definition: 'function', struct_specifier: 'type' }, imports: { preproc_include: /"([^"\n]+)"/ } },
  cpp: { name: 'C++', grammar: 'cpp', symbols: { function_definition: 'function', class_specifier: 'class', struct_specifier: 'type' }, imports: { preproc_include: /"([^"\n]+)"/ } },
  cs: {
    name: 'C#', grammar: 'c_sharp',
    symbols: { class_declaration: 'class', record_declaration: 'class', struct_declaration: 'class', interface_declaration: 'interface', enum_declaration: 'type', method_declaration: 'method', constructor_declaration: 'method' },
    imports: { using_directive: /^using\s+(?:static\s+)?([\w.]+)/ },
  },
  kotlin: { name: 'Kotlin', grammar: 'kotlin', symbols: { class_declaration: 'class', object_declaration: 'class', function_declaration: 'function' }, imports: { import_header: /^import\s+([\w.]+)/ } },
  swift: { name: 'Swift', grammar: 'swift', symbols: { class_declaration: 'class', protocol_declaration: 'interface', function_declaration: 'function' } },
} satisfies Record<string, Language>;

/** The languages with a grammar. */
export const PARSED: Language[] = Object.values(L);

const BY_EXTENSION: Record<string, Language> = {
  js: L.js, mjs: L.js, cjs: L.js, jsx: L.js, ts: L.ts, mts: L.ts, cts: L.ts, tsx: L.tsx, py: L.py, pyi: L.py, go: L.go, java: L.java, rs: L.rust,
  rb: L.ruby, rake: L.ruby, php: L.php, c: L.c, h: L.c, cc: L.cpp, cpp: L.cpp, cxx: L.cpp, hpp: L.cpp, hh: L.cpp, cs: L.cs, kt: L.kotlin, kts: L.kotlin, swift: L.swift,
};
for (const [exts, name] of [
  ['md mdx rst txt', 'Documentation'], ['json jsonc yml yaml toml ini env.example properties', 'Configuration'], ['sql', 'SQL'], ['graphql gql', 'GraphQL'], ['proto', 'Protobuf'],
  ['sh bash zsh', 'Shell'], ['ps1', 'PowerShell'], ['html htm', 'HTML'], ['css scss less', 'CSS'], ['vue', 'Vue'], ['svelte', 'Svelte'], ['tf hcl', 'Terraform'],
  ['scala', 'Scala'], ['ex exs', 'Elixir'], ['dart', 'Dart'], ['lua', 'Lua'], ['r', 'R'], ['zig', 'Zig'],
] as const) for (const e of exts.split(' ')) BY_EXTENSION[e] = { name };

const BY_NAME: Record<string, Language> = { dockerfile: { name: 'Docker' }, makefile: { name: 'Make' }, gemfile: L.ruby, rakefile: L.ruby, 'go.mod': { name: 'Configuration' } };

export function languageOf(path: string): Language | null {
  const file = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return BY_NAME[file] ?? BY_EXTENSION[file.slice(file.lastIndexOf('.') + 1)] ?? null;
}
export const isCode = (l: Language | null) => !!l && !['Documentation', 'Configuration'].includes(l.name);
