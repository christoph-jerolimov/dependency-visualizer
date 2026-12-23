import type { DepKind, ParsedLock, PkgNode, RootRef } from './types';

interface RawEntry {
  name?: string;
  version?: string;
  resolved?: string;
  link?: boolean;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface V1Entry {
  version?: string;
  requires?: Record<string, string>;
  dependencies?: Record<string, V1Entry>;
}

const NM = 'node_modules/';

/** lockfileVersion 1 nests packages; flatten it into the v2/v3 path layout. */
function flattenV1(deps: Record<string, V1Entry>, prefix: string, out: Record<string, RawEntry>) {
  for (const [name, e] of Object.entries(deps)) {
    const path = prefix + NM + name;
    out[path] = { version: e.version, dependencies: e.requires };
    if (e.dependencies) flattenV1(e.dependencies, path + '/', out);
  }
}

const isWorkspacePath = (path: string) => path !== '' && !path.includes(NM);

export function parsePackageLock(text: string): ParsedLock {
  const json = JSON.parse(text);
  let entries: Record<string, RawEntry>;
  if (json.packages && typeof json.packages === 'object') {
    entries = json.packages;
  } else if (json.dependencies && typeof json.dependencies === 'object') {
    entries = {};
    flattenV1(json.dependencies, '', entries);
  } else {
    throw new Error('This package-lock.json contains no packages.');
  }

  /** Node's module resolution: look in the nearest node_modules, then walk up. */
  const resolvePath = (from: string, name: string): string | undefined => {
    let base = from;
    for (;;) {
      const candidate = (base ? base + '/' : '') + NM + name;
      const hit = entries[candidate];
      if (hit) {
        const target = hit.link ? (hit.resolved ?? '') : candidate;
        if (!entries[target] || target === '' || isWorkspacePath(target)) return undefined;
        return target;
      }
      if (base === '') return undefined;
      const nm = base.lastIndexOf('/' + NM);
      if (nm >= 0) base = base.slice(0, nm);
      else if (base.startsWith(NM)) base = '';
      else base = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : '';
    }
  };

  const idOf = (path: string): string => {
    const e = entries[path];
    const name = e.name ?? path.slice(path.lastIndexOf(NM) + NM.length);
    return `${name}@${e.version ?? '?'}`;
  };

  const packages = new Map<string, PkgNode>();
  const depSets = new Map<string, Set<string>>();
  for (const [path, e] of Object.entries(entries)) {
    if (path === '' || isWorkspacePath(path) || e.link) continue;
    const id = idOf(path);
    let set = depSets.get(id);
    if (!set) {
      const at = id.lastIndexOf('@');
      packages.set(id, { id, name: id.slice(0, at), version: id.slice(at + 1), deps: [] });
      depSets.set(id, (set = new Set()));
    }
    for (const group of [e.dependencies, e.optionalDependencies, e.peerDependencies]) {
      for (const name of Object.keys(group ?? {})) {
        const target = resolvePath(path, name);
        if (target) set.add(idOf(target));
      }
    }
  }
  for (const [id, set] of depSets) {
    set.delete(id);
    packages.get(id)!.deps = [...set];
  }

  let roots: RootRef[] | null = null;
  if (entries['']) {
    roots = [];
    for (const [path, e] of Object.entries(entries)) {
      if (path !== '' && !isWorkspacePath(path)) continue;
      const from = path === '' ? undefined : (e.name ?? path);
      const groups: [DepKind, Record<string, unknown> | undefined][] = [
        ['prod', e.dependencies],
        ['optional', e.optionalDependencies],
        ['peer', e.peerDependencies],
        ['dev', e.devDependencies],
      ];
      for (const [kind, group] of groups) {
        for (const name of Object.keys(group ?? {})) {
          const target = resolvePath(path, name);
          if (target) roots.push({ id: idOf(target), kind, from });
        }
      }
    }
  }

  return {
    format: `package-lock.json (v${json.lockfileVersion ?? 1})`,
    projectName: typeof json.name === 'string' ? json.name : undefined,
    packages,
    roots,
    resolve: (name) => {
      const target = resolvePath('', name);
      return target ? idOf(target) : undefined;
    },
  };
}
