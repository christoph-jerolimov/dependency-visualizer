import type { Category } from '../lib/analyze';

export const num = (n: number) => n.toLocaleString('en-US');
export const pct = (part: number, total: number) => {
  if (total === 0) return '0%';
  const p = (part / total) * 100;
  return (p > 0 && p < 1 ? '<1' : Math.round(p).toString()) + '%';
};
export const plural = (n: number, word: string, many = word + 's') => `${num(n)} ${n === 1 ? word : many}`;

/** Truncate a label to roughly fit into the given pixel width (11px text). */
export function fit(label: string, px: number): string {
  const chars = Math.floor(px / 6.2);
  if (label.length <= chars) return label;
  return chars < 4 ? '' : label.slice(0, chars - 1) + '…';
}

export const CATEGORY_LABEL: Record<Category | 'group', string> = {
  direct: 'Direct dependency',
  dev: 'Direct devDependency',
  single: 'Transitive, one dependent',
  shared: 'Transitive, several dependents',
  group: 'Group',
};
