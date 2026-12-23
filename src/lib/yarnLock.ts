import type { ParsedLock, PkgNode, RootRef } from './types';

interface Block {
  keys: string[];
  props: Record<string, string>;
  sections: Record<string, Record<string, string>>;
}

const unquote = (s: string) => {
  const t = s.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
};

const KV = /^(?:"([^"]*)"|([^\s:]+)):?\s*(.*)$/;

/**
 * Minimal reader for both yarn.lock flavours: the classic v1 format
 * (`key "value"`) and the YAML subset used by Yarn Berry (`key: value`).
 */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let block: Block | null = null;
  let section: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      if (!line.endsWith(':')) continue;
      // v1 quotes each descriptor, Berry quotes the whole comma separated list.
      const keys = line
        .slice(0, -1)
        .replace(/"/g, '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      block = { keys, props: {}, sections: {} };
      blocks.push(block);
      section = null;
      continue;
    }
    if (!block) continue;
    const m = KV.exec(line);
    if (!m) continue;
    const key = m[1] ?? m[2];
    const value = unquote(m[3]);
    if (indent === 2) {
      if (m[3] === '') section = block.sections[key] = {};
      else {
        block.props[key] = value;
        section = null;
      }
    } else if (indent === 4 && section && m[3] !== '') {
      section[key] = value;
    }
  }
  return blocks;
}

const nameOf = (descriptor: string) => descriptor.slice(0, descriptor.indexOf('@', 1));

export function parseYarnLock(text: string): ParsedLock {
  const blocks = parseBlocks(text);
  const meta = blocks.find((b) => b.keys.includes('__metadata'));
  const berry = !!meta;

  const byDescriptor = new Map<string, Block>();
  const byName = new Map<string, Block[]>();
  const pkgBlocks: Block[] = [];
  for (const b of blocks) {
    if (b === meta || !b.keys[0]?.includes('@', 1)) continue;
    pkgBlocks.push(b);
    for (const k of b.keys) byDescriptor.set(k, b);
    const name = nameOf(b.keys[0]);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name)!.push(b);
  }
  if (pkgBlocks.length === 0) throw new Error('This yarn.lock contains no packages.');

  const isWorkspace = (b: Block) =>
    berry && ((b.props.resolution ?? '').includes('@workspace:') || b.keys[0].includes('@workspace:'));
  const blockName = (b: Block) => (b.props.resolution ? nameOf(b.props.resolution) : nameOf(b.keys[0]));
  const idOf = (b: Block) => `${blockName(b)}@${b.props.version ?? '?'}`;

  const find = (name: string, range: string): Block | undefined => {
    const exact =
      byDescriptor.get(`${name}@${range}`) ??
      (berry && !/^[a-z]+:/.test(range) ? byDescriptor.get(`${name}@npm:${range}`) : undefined);
    if (exact) return exact;
    // Aliases (npm:other@range) are stored under the alias descriptor; anything
    // else falls back to the only locked version of that name, if unambiguous.
    const candidates = byName.get(name);
    return candidates?.length === 1 ? candidates[0] : undefined;
  };

  const packages = new Map<string, PkgNode>();
  const depSets = new Map<string, Set<string>>();
  for (const b of pkgBlocks) {
    if (isWorkspace(b)) continue;
    const id = idOf(b);
    let set = depSets.get(id);
    if (!set) {
      packages.set(id, { id, name: blockName(b), version: b.props.version ?? '?', deps: [] });
      depSets.set(id, (set = new Set()));
    }
    for (const sec of ['dependencies', 'optionalDependencies']) {
      for (const [name, range] of Object.entries(b.sections[sec] ?? {})) {
        const target = find(name, range);
        if (target && !isWorkspace(target)) set.add(idOf(target));
      }
    }
  }
  for (const [id, set] of depSets) {
    set.delete(id);
    packages.get(id)!.deps = [...set];
  }

  let roots: RootRef[] | null = null;
  let projectName: string | undefined;
  if (berry) {
    roots = [];
    for (const b of pkgBlocks) {
      if (!isWorkspace(b)) continue;
      const isRoot = b.keys.some((k) => k.endsWith('@workspace:.'));
      if (isRoot) projectName = blockName(b);
      for (const [name, range] of Object.entries(b.sections.dependencies ?? {})) {
        const target = find(name, range);
        if (target && !isWorkspace(target)) {
          // Berry merges dependencies and devDependencies in the lockfile.
          roots.push({ id: idOf(target), kind: 'direct', from: isRoot ? undefined : blockName(b) });
        }
      }
    }
  }

  return {
    format: berry ? `yarn.lock (Berry, v${meta!.props.version ?? '?'})` : 'yarn.lock (v1)',
    projectName,
    packages,
    roots,
    resolve: (name, range) => {
      const b = find(name, range);
      return b && !isWorkspace(b) ? idOf(b) : undefined;
    },
  };
}
