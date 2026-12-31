export interface Dependency { ecosystem: 'npm' | 'PyPI' | 'Go' | 'crates.io'; name: string; version: string; dev: boolean; manifest: string; line: number }

const lineOf = (text: string, needle: string) => text.slice(0, Math.max(0, text.indexOf(needle))).split('\n').length;

export function parseManifest(path: string, text: string): Dependency[] {
  const file = path.slice(path.lastIndexOf('/') + 1);
  const out: Dependency[] = [];
  const add = (ecosystem: Dependency['ecosystem'], name: string, version: string, dev: boolean, line: number) => out.push({ ecosystem, name, version, dev, manifest: path, line });
  if (file === 'package.json') {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return [];
    }
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies'])
      for (const [name, version] of Object.entries((j[key] ?? {}) as Record<string, unknown>))
        if (typeof version === 'string') add('npm', name, version, key === 'devDependencies', lineOf(text, `"${name}"`));
  } else if (/^requirements.*\.txt$/.test(file)) {
    text.split('\n').forEach((l, i) => {
      const m = /^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*([=<>~!]=?=?\s*[^\s;#]+)?/.exec(l);
      if (m) add('PyPI', m[1]!, (m[2] ?? '').replace(/\s/g, ''), /dev|test/.test(file), i + 1);
    });
  } else if (file === 'go.mod') {
    text.split('\n').forEach((l, i) => {
      const m = /^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/\S+)\s+(v\d\S*)/.exec(l);
      if (m) add('Go', m[1]!, m[2]!, false, i + 1);
    });
  } else if (file === 'Cargo.toml' || file === 'pyproject.toml') {
    let section = '';
    text.split('\n').forEach((l, i) => {
      section = /^\s*\[([^\]]+)\]/.exec(l)?.[1] ?? section;
      if (file === 'Cargo.toml' && /(^|\.)(dev-|build-)?dependencies$/.test(section)) {
        const m = /^\s*([\w-]+)\s*=\s*(?:"([^"]+)"|\{.*?version\s*=\s*"([^"]+)")/.exec(l);
        if (m) add('crates.io', m[1]!, m[2] ?? m[3]!, section.includes('dev-'), i + 1);
      } else if (file === 'pyproject.toml' && /^(project|dependency-groups|project\.optional-dependencies)$/.test(section)) {
        const m = /^\s*(?:dependencies\s*=\s*\[\s*)?["']([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*([=<>~!]=?[^"';]+)?/.exec(l);
        if (m) add('PyPI', m[1]!, (m[2] ?? '').trim(), section !== 'project', i + 1);
      } else if (section.startsWith('tool.poetry') && section.endsWith('dependencies')) {
        const m = /^\s*([\w.-]+)\s*=\s*(?:"([^"]+)"|\{.*?version\s*=\s*"([^"]+)")/.exec(l);
        if (m && m[1] !== 'python') add('PyPI', m[1]!, m[2] ?? m[3]!, section.includes('dev'), i + 1);
      }
    });
  }
  return out;
}

/** The lowest version a range allows, which is what an advisory lookup needs. Null when the range has no lower bound. */
export function lowestVersion(range: string): { version: string; exact: boolean } | null {
  const m = /^(==|=|>=|~=|~>|~|\^|v)?\s*(\d+(?:\.\d+){0,3}(?:[-+][\w.]+)?)$/.exec(range.trim());
  if (!m) return null;
  return { version: m[2]!, exact: !m[1] || m[1] === '=' || m[1] === '==' || m[1] === 'v' };
}
