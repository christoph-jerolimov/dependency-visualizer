import { parse } from 'yaml';
import type { DepKind, ParsedLock, PkgNode, RootRef } from './types';

type Ref = string | { version?: string } | null | undefined;
type DepMap = Record<string, Ref>;

interface Snapshot {
  name?: string;
  version?: string;
  dependencies?: DepMap;
  optionalDependencies?: DepMap;
}

interface Importer {
  dependencies?: DepMap;
  devDependencies?: DepMap;
  optionalDependencies?: DepMap;
}

/**
 * Split a package key into name and version, dropping the peer suffix.
 * v9: `name@1.0.0(peer@2.0.0)`, v6: `/name@1.0.0(peer@2.0.0)`, v5: `/name/1.0.0_peer@2.0.0`.
 */
export function parseKey(key: string): { name: string; version: string } {
  let k = key.startsWith('/') ? key.slice(1) : key;
  // The name ends at the first `@` (v6+) or `/` (v5) after an optional scope.
  const start = k.startsWith('@') ? k.indexOf('/') + 1 : 0;
  const at = k.indexOf('@', Math.max(start, 1));
  const slash = k.indexOf('/', start);
  if (slash > 0 && (at < 0 || slash < at)) {
    const version = k.slice(slash + 1);
    const peers = version.indexOf('_');
    return { name: k.slice(0, slash), version: peers > 0 ? version.slice(0, peers) : version };
  }
  const paren = k.indexOf('(');
  if (paren > 0) k = k.slice(0, paren);
  return { name: k.slice(0, at), version: k.slice(at + 1) };
}

export function parsePnpmLock(text: string): ParsedLock {
  const doc = parse(text) as Record<string, unknown> | null;
  if (!doc || typeof doc !== 'object') throw new Error('This pnpm-lock.yaml could not be read.');
  // v9 splits metadata (packages) from the resolved graph (snapshots).
  const snapshots = (doc.snapshots ?? doc.packages ?? {}) as Record<string, Snapshot | null>;
  const meta = (doc.packages ?? {}) as Record<string, Snapshot | null>;
  if (Object.keys(snapshots).length === 0) throw new Error('This pnpm-lock.yaml contains no packages.');

  const ids = new Map<string, string>();
  for (const [key, snap] of Object.entries(snapshots)) {
    const parsed = parseKey(key);
    const paren = key.indexOf('(');
    const m = snap?.name ? snap : meta[paren > 0 ? key.slice(0, paren) : key];
    // Tarball and git packages carry their real name and version as fields.
    ids.set(key, `${m?.name ?? parsed.name}@${m?.version ?? parsed.version}`);
  }

  const lookup = (name: string, ref: Ref): string | undefined => {
    const version = typeof ref === 'string' ? ref : ref?.version;
    if (!version || /^(link|workspace):/.test(version)) return undefined;
    // Plain version (per lockfile generation), or a full key for aliases.
    for (const key of [`${name}@${version}`, `/${name}@${version}`, `/${name}/${version}`, version]) {
      const id = ids.get(key);
      if (id) return id;
    }
    return undefined;
  };

  const packages = new Map<string, PkgNode>();
  const depSets = new Map<string, Set<string>>();
  for (const [key, snap] of Object.entries(snapshots)) {
    const id = ids.get(key)!;
    let set = depSets.get(id);
    if (!set) {
      const at = id.lastIndexOf('@');
      packages.set(id, { id, name: id.slice(0, at), version: id.slice(at + 1), deps: [] });
      depSets.set(id, (set = new Set()));
    }
    // Resolved peer dependencies are already part of `dependencies` here.
    for (const group of [snap?.dependencies, snap?.optionalDependencies]) {
      for (const [name, ref] of Object.entries(group ?? {})) {
        const target = lookup(name, ref);
        if (target) set.add(target);
      }
    }
  }
  for (const [id, set] of depSets) {
    set.delete(id);
    packages.get(id)!.deps = [...set];
  }

  // Single-project lockfiles before v9 keep the importer at the top level.
  const importers = (doc.importers ?? { '.': doc }) as Record<string, Importer | null>;
  const roots: RootRef[] = [];
  for (const [path, imp] of Object.entries(importers)) {
    const groups: [DepKind, DepMap | undefined][] = [
      ['prod', imp?.dependencies],
      ['optional', imp?.optionalDependencies],
      ['dev', imp?.devDependencies],
    ];
    for (const [kind, group] of groups) {
      for (const [name, ref] of Object.entries(group ?? {})) {
        const id = lookup(name, ref);
        if (id) roots.push({ id, kind, from: path === '.' ? undefined : path });
      }
    }
  }

  const byName = new Map<string, string[]>();
  for (const p of packages.values()) byName.set(p.name, [...(byName.get(p.name) ?? []), p.id]);
  return {
    format: `pnpm-lock.yaml (v${doc.lockfileVersion ?? '?'})`,
    packages,
    roots,
    resolve: (name) => {
      const candidates = byName.get(name);
      return candidates?.length === 1 ? candidates[0] : undefined;
    },
  };
}
