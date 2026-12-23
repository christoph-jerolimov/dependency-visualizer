import type { DepKind, PackageJsonInfo, ParsedLock, RootRef } from './types';

export interface GraphNode {
  idx: number;
  id: string;
  name: string;
  version: string;
  deps: number[];
  dependents: number[];
  /** Set when the project itself depends on this package. */
  root?: { kind: DepKind; from: string[] };
  /** Shortest distance from the project (direct dependencies are 1). */
  depth: number;
  /** Previous package on a shortest path from the project, -1 for direct dependencies. */
  parent: number;
  /** Immediate dominator: the closest package every path to this one goes through (-1 = project). */
  idom: number;
  domChildren: number[];
  /** Packages that exist only because of this one, itself included. */
  exclusive: number;
  /** Everything this package pulls in, itself included, shared or not. */
  transitive: number;
  /** Number of direct dependencies that (transitively) lead to this package. */
  viaCount: number;
  viaSample: number[];
}

export interface Analysis {
  format: string;
  projectName?: string;
  nodes: GraphNode[];
  roots: number[];
  total: number;
  maxDepth: number;
  /** Package names installed in more than one version. */
  multiVersion: number;
  /** Packages in the lockfile that nothing leads to. */
  unreachable: number;
  /** 'lockfile' | 'package.json' | 'inferred' */
  rootSource: 'lockfile' | 'package.json' | 'inferred';
  inferredRoots: number;
}

const KIND_RANK: Record<DepKind, number> = { prod: 0, direct: 1, optional: 2, peer: 3, dev: 4, inferred: 5 };

export function analyze(lock: ParsedLock, packageJsons: PackageJsonInfo[] = []): Analysis {
  const pkgs = lock.packages;

  // 1. Entry points.
  let refs: RootRef[] = [];
  let rootSource: Analysis['rootSource'] = 'inferred';
  if (lock.roots && lock.roots.length > 0) {
    refs = [...lock.roots];
    rootSource = 'lockfile';
    // Berry doesn't record prod vs dev; a package.json can tell.
    const kinds = new Map<string, DepKind>();
    for (const pj of packageJsons) for (const d of pj.deps) if (!kinds.has(d.name)) kinds.set(d.name, d.kind);
    refs = refs.map((r) => {
      const name = pkgs.get(r.id)?.name;
      return r.kind === 'direct' && name && kinds.has(name) ? { ...r, kind: kinds.get(name)! } : r;
    });
  } else {
    for (const pj of packageJsons) {
      for (const d of pj.deps) {
        const id = lock.resolve(d.name, d.range);
        if (id) refs.push({ id, kind: d.kind, from: packageJsons.length > 1 ? pj.name : undefined });
      }
    }
    if (refs.length > 0) rootSource = 'package.json';
  }

  const rootInfo = new Map<string, { kind: DepKind; from: string[] }>();
  const addRoot = (r: RootRef) => {
    if (!pkgs.has(r.id)) return;
    const cur = rootInfo.get(r.id);
    if (!cur) rootInfo.set(r.id, { kind: r.kind, from: r.from ? [r.from] : [] });
    else {
      if (KIND_RANK[r.kind] < KIND_RANK[cur.kind]) cur.kind = r.kind;
      if (r.from && !cur.from.includes(r.from)) cur.from.push(r.from);
    }
  };
  refs.forEach(addRoot);

  // 2. Reachability; packages nothing depends on become inferred entry points
  //    (workspace dependencies, or everything when no entry points are known).
  const reached = new Set<string>();
  const visit = (start: string) => {
    const stack = [start];
    reached.add(start);
    while (stack.length) {
      for (const d of pkgs.get(stack.pop()!)!.deps) {
        if (pkgs.has(d) && !reached.has(d)) {
          reached.add(d);
          stack.push(d);
        }
      }
    }
  };
  for (const id of rootInfo.keys()) if (!reached.has(id)) visit(id);
  const hasDependents = new Set<string>();
  for (const p of pkgs.values()) for (const d of p.deps) hasDependents.add(d);
  let inferredRoots = 0;
  for (const id of pkgs.keys()) {
    if (!reached.has(id) && !hasDependents.has(id)) {
      addRoot({ id, kind: 'inferred' });
      inferredRoots++;
      visit(id);
    }
  }

  // 3. Index the reachable graph.
  const index = new Map<string, number>();
  const nodes: GraphNode[] = [];
  for (const p of pkgs.values()) {
    if (!reached.has(p.id)) continue;
    index.set(p.id, nodes.length);
    nodes.push({
      idx: nodes.length,
      id: p.id,
      name: p.name,
      version: p.version,
      deps: [],
      dependents: [],
      root: rootInfo.get(p.id),
      depth: 0,
      parent: -1,
      idom: -1,
      domChildren: [],
      exclusive: 1,
      transitive: 1,
      viaCount: 0,
      viaSample: [],
    });
  }
  const n = nodes.length;
  for (const node of nodes) {
    for (const d of pkgs.get(node.id)!.deps) {
      const j = index.get(d);
      if (j !== undefined) {
        node.deps.push(j);
        nodes[j].dependents.push(node.idx);
      }
    }
  }
  const roots = nodes.filter((x) => x.root).map((x) => x.idx);

  // 4. Shortest paths from the project (BFS).
  let maxDepth = 0;
  {
    const seen = new Uint8Array(n);
    let frontier = roots.slice();
    for (const r of frontier) {
      seen[r] = 1;
      nodes[r].depth = 1;
    }
    while (frontier.length) {
      const next: number[] = [];
      for (const u of frontier) {
        maxDepth = Math.max(maxDepth, nodes[u].depth);
        for (const v of nodes[u].deps) {
          if (!seen[v]) {
            seen[v] = 1;
            nodes[v].depth = nodes[u].depth + 1;
            nodes[v].parent = u;
            next.push(v);
          }
        }
      }
      frontier = next;
    }
  }

  // 5. Dominator tree (Cooper-Harvey-Kennedy). Index n is the virtual project node.
  const order: number[] = []; // postorder, virtual root last
  {
    const state = new Uint8Array(n + 1);
    const stack: [number, number][] = [[n, 0]];
    state[n] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const succ = top[0] === n ? roots : nodes[top[0]].deps;
      if (top[1] < succ.length) {
        const v = succ[top[1]++];
        if (!state[v]) {
          state[v] = 1;
          stack.push([v, 0]);
        }
      } else {
        order.push(top[0]);
        stack.pop();
      }
    }
  }
  const po = new Int32Array(n + 1);
  order.forEach((v, i) => (po[v] = i));
  const idom = new Int32Array(n + 1).fill(-1);
  idom[n] = n;
  const intersect = (a: number, b: number) => {
    while (a !== b) {
      while (po[a] < po[b]) a = idom[a];
      while (po[b] < po[a]) b = idom[b];
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = order.length - 2; i >= 0; i--) {
      const v = order[i];
      let best = nodes[v].root ? n : -1;
      for (const p of nodes[v].dependents) {
        if (idom[p] === -1) continue;
        best = best === -1 ? p : intersect(p, best);
      }
      if (best !== -1 && idom[v] !== best) {
        idom[v] = best;
        changed = true;
      }
    }
  }
  // Children come before their dominator in postorder, so one pass sums subtrees.
  for (let i = 0; i < order.length - 1; i++) {
    const v = order[i];
    const d = idom[v];
    nodes[v].idom = d === n ? -1 : d;
    if (d !== n) {
      nodes[d].exclusive += nodes[v].exclusive;
      nodes[d].domChildren.push(v);
    }
  }

  // 6. Transitive closure sizes and which direct dependencies lead where.
  {
    const stamp = new Int32Array(n).fill(-1);
    const stack: number[] = [];
    for (let s = 0; s < n; s++) {
      let count = 0;
      const isRoot = !!nodes[s].root;
      stack.push(s);
      stamp[s] = s;
      while (stack.length) {
        const u = stack.pop()!;
        count++;
        if (isRoot) {
          const t = nodes[u];
          t.viaCount++;
          if (t.viaSample.length < 4) t.viaSample.push(s);
        }
        for (const v of nodes[u].deps) {
          if (stamp[v] !== s) {
            stamp[v] = s;
            stack.push(v);
          }
        }
      }
      nodes[s].transitive = count;
    }
  }

  const versions = new Map<string, number>();
  for (const x of nodes) versions.set(x.name, (versions.get(x.name) ?? 0) + 1);
  let multiVersion = 0;
  for (const c of versions.values()) if (c > 1) multiVersion++;

  return {
    format: lock.format,
    projectName: lock.projectName ?? packageJsons.find((p) => p.name)?.name,
    nodes,
    roots,
    total: n,
    maxDepth,
    multiVersion,
    unreachable: pkgs.size - n,
    rootSource: rootSource === 'inferred' || roots.length === inferredRoots ? 'inferred' : rootSource,
    inferredRoots,
  };
}

/** How many packages disappear when the given packages vanish from the tree. */
export function simulateRemoval(a: Analysis, removed: ReadonlySet<number>): number {
  if (removed.size === 0) return 0;
  const seen = new Uint8Array(a.total);
  const stack: number[] = [];
  let kept = 0;
  for (const r of a.roots) {
    if (!removed.has(r) && !seen[r]) {
      seen[r] = 1;
      stack.push(r);
    }
  }
  while (stack.length) {
    const u = stack.pop()!;
    kept++;
    for (const v of a.nodes[u].deps) {
      if (!seen[v] && !removed.has(v)) {
        seen[v] = 1;
        stack.push(v);
      }
    }
  }
  return a.total - kept;
}

/** Shortest chain of packages from the project to the given one. */
export function pathTo(a: Analysis, idx: number): GraphNode[] {
  const path: GraphNode[] = [];
  for (let i = idx; i !== -1; i = a.nodes[i].parent) path.unshift(a.nodes[i]);
  return path;
}

export type Category = 'direct' | 'dev' | 'single' | 'shared';

/** direct/dev: declared by the project. single: one dependent. shared: several dependents. */
export function categoryOf(node: GraphNode): Category {
  if (node.root) return node.root.kind === 'dev' ? 'dev' : 'direct';
  return node.dependents.length > 1 ? 'shared' : 'single';
}
