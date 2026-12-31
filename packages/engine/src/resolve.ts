import { posix } from 'node:path';
import type { Language } from './languages.ts';

const JS_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte'];

/** Maps import specifiers to repository paths. For Go the result is a package directory. */
export function importResolver(paths: Iterable<string>) {
  const files = new Set(paths);
  const byName = new Map<string, string[]>();
  const dirs = new Set<string>();
  for (const p of files) {
    const name = posix.basename(p);
    byName.set(name, [...(byName.get(name) ?? []), p]);
    dirs.add(posix.dirname(p));
  }
  const first = (candidates: string[]) => candidates.find((c) => files.has(c)) ?? null;
  /** The only file whose path ends this way. Ambiguity gives no answer rather than a wrong one. */
  const bySuffix = (suffix: string) => {
    const hits = (byName.get(posix.basename(suffix)) ?? []).filter((p) => p === suffix || p.endsWith(`/${suffix}`));
    return hits.length === 1 ? hits[0]! : null;
  };
  const js = (base: string) => {
    const bare = base.replace(/\.(m|c)?jsx?$/, '');
    return [base, ...JS_EXT.map((e) => bare + e), ...JS_EXT.map((e) => base + e), ...JS_EXT.map((e) => `${base}/index${e}`)];
  };

  return (from: string, spec: string, language: Language): string | null => {
    const dir = posix.dirname(from);
    switch (language.grammar) {
      case 'javascript': case 'typescript': case 'tsx': {
        if (spec.startsWith('.')) return first(js(posix.join(dir, spec)));
        const alias = /^[@~]\/(.+)/.exec(spec)?.[1];
        if (!alias) return null;
        // The nearest directory above the importing file that has a match, with or without src/.
        for (let d = dir; ; d = posix.dirname(d)) {
          const hit = first([...js(posix.join(d, alias)), ...js(posix.join(d, 'src', alias))]);
          if (hit || d === '.' || d === '/') return hit;
        }
      }
      case 'python': {
        const dots = /^\.*/.exec(spec)![0].length;
        const rest = spec.slice(dots).replaceAll('.', '/');
        if (dots) {
          const base = posix.join(dir, '../'.repeat(dots - 1), rest);
          return first([`${base}.py`, `${base}/__init__.py`]);
        }
        return first([`${rest}.py`, `${rest}/__init__.py`, `src/${rest}.py`, `src/${rest}/__init__.py`]) ?? (rest.includes('/') ? bySuffix(`${rest}.py`) : null);
      }
      case 'go': {
        // module/path/pkg/sub: the longest tail that is a directory here.
        const parts = spec.split('/');
        for (let i = parts[0]!.includes('.') ? 1 : 0; i < parts.length; i++) if (dirs.has(parts.slice(i).join('/'))) return parts.slice(i).join('/');
        return null;
      }
      case 'java': case 'kotlin': {
        const p = spec.replaceAll('.', '/');
        return bySuffix(`${p}.java`) ?? bySuffix(`${p}.kt`);
      }
      case 'rust': {
        if (spec.startsWith('mod ')) {
          const name = spec.slice(4).trim();
          const stem = posix.basename(from, '.rs');
          const base = ['mod', 'lib', 'main'].includes(stem) ? dir : posix.join(dir, stem);
          return first([posix.join(base, `${name}.rs`), posix.join(base, name, 'mod.rs')]);
        }
        const [root, ...rest] = spec.split('::');
        if (root !== 'crate') return null;
        const src = from.slice(0, from.lastIndexOf('src/') + 4);
        for (let n = rest.length; n > 0; n--) {
          const hit = first([`${src}${rest.slice(0, n).join('/')}.rs`, `${src}${rest.slice(0, n).join('/')}/mod.rs`]);
          if (hit) return hit;
        }
        return null;
      }
      case 'ruby': {
        const name = spec.replace(/^require(?:_relative)?\s*\(?\s*['"]/, '').replace(/\.rb$/, '');
        return spec.startsWith('require_relative') ? first([posix.join(dir, `${name}.rb`)]) : first([`lib/${name}.rb`, `app/${name}.rb`]);
      }
      case 'php': {
        const parts = spec.split('\\').filter(Boolean);
        for (let i = 0; i < parts.length; i++) {
          const hit = bySuffix(`${parts.slice(i).join('/')}.php`);
          if (hit) return hit;
        }
        return null;
      }
      case 'c': case 'cpp':
        return first([posix.join(dir, spec), spec, `include/${spec}`, `src/${spec}`]) ?? bySuffix(posix.normalize(spec));
      default:
        return null;
    }
  };
}
