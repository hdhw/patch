'use client';
import { useEffect, useState } from 'react';
import type { HighlighterCore } from 'shiki/core';

export interface Token { content: string; htmlStyle?: Record<string, string> | undefined }
const load = {
  typescript: () => import('shiki/langs/typescript.mjs'), tsx: () => import('shiki/langs/tsx.mjs'), javascript: () => import('shiki/langs/javascript.mjs'), jsx: () => import('shiki/langs/jsx.mjs'), python: () => import('shiki/langs/python.mjs'), go: () => import('shiki/langs/go.mjs'),
  java: () => import('shiki/langs/java.mjs'), rust: () => import('shiki/langs/rust.mjs'), ruby: () => import('shiki/langs/ruby.mjs'), php: () => import('shiki/langs/php.mjs'), c: () => import('shiki/langs/c.mjs'), cpp: () => import('shiki/langs/cpp.mjs'), csharp: () => import('shiki/langs/csharp.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'), swift: () => import('shiki/langs/swift.mjs'), json: () => import('shiki/langs/json.mjs'), yaml: () => import('shiki/langs/yaml.mjs'), sql: () => import('shiki/langs/sql.mjs'), css: () => import('shiki/langs/css.mjs'), html: () => import('shiki/langs/html.mjs'),
  bash: () => import('shiki/langs/bash.mjs'), dockerfile: () => import('shiki/langs/dockerfile.mjs'), toml: () => import('shiki/langs/toml.mjs'), markdown: () => import('shiki/langs/markdown.mjs'),
};
type Lang = keyof typeof load;
const ALIAS: Record<string, Lang> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', rs: 'rust', rb: 'ruby', h: 'c', cc: 'cpp', hpp: 'cpp', cs: 'csharp', kt: 'kotlin', yml: 'yaml', sh: 'bash', md: 'markdown', htm: 'html', scss: 'css',
};
export function langOf(name: string): Lang | null {
  const ext = name.split('/').pop()!.toLowerCase().split('.').pop()!;
  return ALIAS[ext] ?? (ext in load ? (ext as Lang) : null);
}

let core: Promise<HighlighterCore> | undefined;
const ready = () => (core ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript'), import('shiki/themes/github-dark-default.mjs'), import('shiki/themes/github-light-default.mjs')])
  // The JavaScript engine needs no WebAssembly, so the content security policy can stay strict.
  .then(([s, e, dark, light]) => s.createHighlighterCore({ themes: [dark.default, light.default], langs: [], engine: e.createJavaScriptRegexEngine({ forgiving: true }) })));

/** Colored tokens per line, or null until they are ready. Code always shows as plain text first. */
export function useTokens(code: string, lang: Lang | null): Token[][] | null {
  const [tokens, setTokens] = useState<{ code: string; lines: Token[][] } | null>(null);
  useEffect(() => {
    let current = true;
    if (lang && code.length < 200_000) void (async () => {
      const h = await ready();
      await h.loadLanguage(await load[lang]());
      if (current) setTokens({ code, lines: h.codeToTokens(code, { lang, themes: { light: 'github-light-default', dark: 'github-dark-default' }, defaultColor: false }).tokens as Token[][] });
    })().catch(() => undefined);
    return () => { current = false; };
  }, [code, lang]);
  return tokens?.code === code ? tokens.lines : null;
}
