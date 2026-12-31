import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

const merge = extendTailwindMerge({ extend: { classGroups: { 'font-size': [{ text: ['ui'] }] } } });
export const cn = (...c: ClassValue[]) => merge(clsx(c));
