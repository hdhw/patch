import { expect, it } from 'vitest';
import { PARSED } from '../../../packages/engine/src/languages.ts';
import { LANGUAGES } from '../src/lib/facts.ts';

it('advertises exactly the languages the parser supports', () => {
  const names = (strict: boolean) => [...new Set(PARSED.filter((l) => !!l.strict === strict).map((l) => l.name))].sort();
  expect([...LANGUAGES.full].sort()).toEqual(names(true));
  expect([...LANGUAGES.structure].sort()).toEqual(names(false));
});
