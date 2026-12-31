import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** The order is the order of the menu. */
export const DOCS = [
  ['index', 'Quick start'], ['reviews', 'How a review works'], ['effort', 'Effort levels'], ['configuration', '.patch.yml'], ['fixes', 'Fixes'], ['chat', 'Chat'], ['providers', 'AI providers'], ['privacy', 'Data and privacy'],
] as const;
export const docHref = (slug: string) => (slug === 'index' ? '/docs' : `/docs/${slug}`);
export const readContent = async (file: string) => (await readFile(path.join(process.cwd(), 'content', file), 'utf8')).replace(/\r\n/g, '\n');
