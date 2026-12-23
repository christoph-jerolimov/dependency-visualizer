import type { Analysis, Category, GraphNode } from './analyze';
import { categoryOf } from './analyze';

export type TreeMode = 'exclusive' | 'path';

export interface TreeDatum {
  key: string;
  label: string;
  node?: GraphNode;
  category: Category | 'group';
  parent?: TreeDatum;
  children: TreeDatum[];
  /** number of packages in this subtree, itself included */
  size: number;
}

export const ROOT_KEY = '__root__';
export const SHARED_KEY = '__shared__';

/**
 * Turn the dependency graph into a tree in which every package appears once.
 * - exclusive: the dominator tree. A package sits under the one package whose
 *   removal would remove it too, so a node's size is its removal win.
 * - path: a shortest-path tree. A package sits under the first package that
 *   pulls it in, like a deduplicated `npm ls`.
 */
export function buildTree(a: Analysis, mode: TreeMode): { root: TreeDatum; byKey: Map<string, TreeDatum> } {
  const byKey = new Map<string, TreeDatum>();
  const data: TreeDatum[] = a.nodes.map((node) => ({
    key: node.id,
    label: node.name,
    node,
    category: categoryOf(node),
    children: [],
    size: 1,
  }));
  const root: TreeDatum = { key: ROOT_KEY, label: a.projectName ?? 'project', category: 'group', children: [], size: 0 };
  const shared: TreeDatum = {
    key: SHARED_KEY,
    label: 'shared between direct dependencies',
    category: 'group',
    children: [],
    size: 0,
    parent: root,
  };
  const attach = (child: TreeDatum, parent: TreeDatum) => {
    child.parent = parent;
    parent.children.push(child);
  };
  for (const d of data) {
    const node = d.node!;
    const p = mode === 'exclusive' ? node.idom : node.parent;
    if (p !== -1) attach(d, data[p]);
    else attach(d, node.root ? root : shared);
  }
  if (shared.children.length) root.children.push(shared);

  // Subtree sizes, iteratively (trees can be deep).
  const order: TreeDatum[] = [];
  const stack = [root];
  while (stack.length) {
    const d = stack.pop()!;
    order.push(d);
    stack.push(...d.children);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const d = order[i];
    d.size = (d.node ? 1 : 0) + d.children.reduce((s, c) => s + c.size, 0);
    d.children.sort((x, y) => y.size - x.size || x.label.localeCompare(y.label));
    byKey.set(d.key, d);
  }
  return { root, byKey };
}

export interface Pruned {
  datum: TreeDatum;
  value: number;
  children?: Pruned[];
}

/** Copy of a subtree cut off at maxDepth, for d3-hierarchy. Cut-off nodes keep their full size. */
export function prune(d: TreeDatum, maxDepth: number): Pruned {
  if (maxDepth === 0 || d.children.length === 0) return { datum: d, value: d.size };
  return { datum: d, value: d.node ? 1 : 0, children: d.children.map((c) => prune(c, maxDepth - 1)) };
}
