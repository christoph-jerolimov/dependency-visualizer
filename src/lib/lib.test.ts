import { describe, expect, it } from 'vitest';
import { analyze, simulateRemoval } from './analyze';
import { parsePackageLock } from './packageLock';
import { classify, parsePackageJson } from './parse';
import { parseKey, parsePnpmLock } from './pnpmLock';
import { buildTree } from './tree';
import { parseYarnLock } from './yarnLock';

// project -> a -> (b, shared), c -> shared, dev: d -> a@1 (nested old version)
const LOCK = JSON.stringify({
  name: 'demo',
  lockfileVersion: 3,
  packages: {
    '': { name: 'demo', dependencies: { a: '^2.0.0', c: '^1.0.0' }, devDependencies: { d: '^1.0.0' } },
    'node_modules/a': { version: '2.0.0', dependencies: { b: '^1.0.0', shared: '^1.0.0' } },
    'node_modules/b': { version: '1.0.0' },
    'node_modules/c': { version: '1.0.0', dependencies: { shared: '^1.0.0' } },
    'node_modules/shared': { version: '1.0.0', dependencies: { leaf: '^1.0.0' } },
    'node_modules/leaf': { version: '1.0.0' },
    'node_modules/d': { version: '1.0.0', dev: true, dependencies: { a: '^1.0.0' } },
    'node_modules/d/node_modules/a': { version: '1.0.0', dev: true },
  },
});

const YARN_V1 = `# yarn lockfile v1

a@^2.0.0:
  version "2.0.0"
  dependencies:
    b "^1.0.0"
    "@scope/shared" "^1.0.0"

b@^1.0.0, b@^1.1.0:
  version "1.1.0"

c@^1.0.0:
  version "1.0.0"
  dependencies:
    "@scope/shared" "^1.0.0"

"@scope/shared@^1.0.0":
  version "1.0.0"
  optionalDependencies:
    leaf "^1.0.0"

leaf@^1.0.0:
  version "1.0.0"
`;

const YARN_BERRY = `__metadata:
  version: 8
  cacheKey: 10

"a@npm:^2.0.0":
  version: 2.0.0
  resolution: "a@npm:2.0.0"
  dependencies:
    b: "npm:^1.0.0"
  checksum: abc
  languageName: node
  linkType: hard

"b@npm:^1.0.0, b@npm:^1.1.0":
  version: 1.1.0
  resolution: "b@npm:1.1.0"
  languageName: node
  linkType: hard

"demo@workspace:.":
  version: 0.0.0-use.local
  resolution: "demo@workspace:."
  dependencies:
    a: "npm:^2.0.0"
    b: "npm:^1.1.0"
  languageName: unknown
  linkType: soft
`;

const byId = (a: ReturnType<typeof analyze>, id: string) => a.nodes.find((x) => x.id === id)!;

describe('package-lock.json', () => {
  const a = analyze(parsePackageLock(LOCK));
  it('reads entry points and nested versions', () => {
    expect(a.total).toBe(7);
    expect(a.rootSource).toBe('lockfile');
    expect(byId(a, 'a@2.0.0').root?.kind).toBe('prod');
    expect(byId(a, 'd@1.0.0').root?.kind).toBe('dev');
    expect(byId(a, 'd@1.0.0').deps.map((i) => a.nodes[i].id)).toEqual(['a@1.0.0']);
    expect(a.multiVersion).toBe(1);
  });
  it('separates exclusive from transitive counts', () => {
    expect(byId(a, 'a@2.0.0').transitive).toBe(4); // a, b, shared, leaf
    expect(byId(a, 'a@2.0.0').exclusive).toBe(2); // a, b - shared is kept alive by c
    expect(byId(a, 'shared@1.0.0').exclusive).toBe(2);
    expect(byId(a, 'shared@1.0.0').idom).toBe(-1);
    expect(byId(a, 'shared@1.0.0').viaCount).toBe(2);
    expect(byId(a, 'leaf@1.0.0').depth).toBe(3);
  });
  it('simulates combined removals', () => {
    const idx = (id: string) => byId(a, id).idx;
    expect(simulateRemoval(a, new Set([idx('a@2.0.0')]))).toBe(2);
    expect(simulateRemoval(a, new Set([idx('a@2.0.0'), idx('c@1.0.0')]))).toBe(5);
  });
  it('builds a tree containing every package once', () => {
    for (const mode of ['exclusive', 'path'] as const) {
      expect(buildTree(a, mode).root.size).toBe(7);
    }
  });
  it('reads lockfileVersion 1', () => {
    const v1 = JSON.stringify({
      lockfileVersion: 1,
      dependencies: {
        a: { version: '2.0.0', requires: { b: '^1.0.0' } },
        b: { version: '1.0.0' },
        d: { version: '1.0.0', requires: { a: '^1.0.0' }, dependencies: { a: { version: '1.0.0' } } },
      },
    });
    const r = analyze(parsePackageLock(v1), [parsePackageJson('{"dependencies":{"a":"^2.0.0"},"devDependencies":{"d":"1"}}')]);
    expect(r.total).toBe(4);
    expect(r.rootSource).toBe('package.json');
    expect(r.roots.length).toBe(2);
  });
});

describe('yarn.lock', () => {
  it('reads v1 and infers entry points', () => {
    const a = analyze(parseYarnLock(YARN_V1));
    expect(a.total).toBe(5);
    expect(a.rootSource).toBe('inferred');
    expect(a.roots.map((i) => a.nodes[i].id).sort()).toEqual(['a@2.0.0', 'c@1.0.0']);
    expect(byId(a, '@scope/shared@1.0.0').exclusive).toBe(2);
  });
  it('uses package.json for v1 entry points', () => {
    const pj = parsePackageJson('{"name":"x","dependencies":{"a":"^2.0.0","b":"^1.1.0"},"devDependencies":{"c":"^1.0.0"}}');
    const a = analyze(parseYarnLock(YARN_V1), [pj]);
    expect(a.rootSource).toBe('package.json');
    expect(a.roots.length).toBe(3);
    expect(byId(a, 'c@1.0.0').root?.kind).toBe('dev');
    expect(byId(a, 'a@2.0.0').exclusive).toBe(1); // b is a direct dependency as well
  });
  it('reads Berry workspaces as entry points', () => {
    const a = analyze(parseYarnLock(YARN_BERRY));
    expect(a.total).toBe(2);
    expect(a.projectName).toBe('demo');
    expect(a.rootSource).toBe('lockfile');
    expect(a.roots.length).toBe(2);
  });
});

const PNPM_V9 = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      a:
        specifier: ^2.0.0
        version: 2.0.0(peer@1.0.0)
      c:
        specifier: ^1.0.0
        version: 1.0.0
      local:
        specifier: workspace:*
        version: link:packages/local
    devDependencies:
      '@scope/d':
        specifier: ^1.0.0
        version: 1.0.0

  packages/local:
    dependencies:
      leaf:
        specifier: ^1.0.0
        version: 1.0.0

packages:

  a@2.0.0:
    resolution: {integrity: sha512-x}
    peerDependencies:
      peer: ^1.0.0

  c@1.0.0:
    resolution: {integrity: sha512-x}

  '@scope/d@1.0.0':
    resolution: {integrity: sha512-x}

  leaf@1.0.0:
    resolution: {integrity: sha512-x}

  peer@1.0.0:
    resolution: {integrity: sha512-x}

snapshots:

  a@2.0.0(peer@1.0.0):
    dependencies:
      leaf: 1.0.0
      peer: 1.0.0

  c@1.0.0:
    optionalDependencies:
      leaf: 1.0.0

  '@scope/d@1.0.0':
    dependencies:
      aliased: a@2.0.0(peer@1.0.0)

  leaf@1.0.0: {}

  peer@1.0.0: {}
`;

const PNPM_V6 = `lockfileVersion: '6.0'

dependencies:
  a:
    specifier: ^2.0.0
    version: 2.0.0(peer@1.0.0)

packages:

  /a@2.0.0(peer@1.0.0):
    resolution: {integrity: sha512-x}
    dependencies:
      '@scope/b': 1.0.0
      peer: 1.0.0
    dev: false

  /@scope/b@1.0.0:
    resolution: {integrity: sha512-x}
    dev: false

  /peer@1.0.0:
    resolution: {integrity: sha512-x}
    dev: false
`;

const PNPM_V5 = `lockfileVersion: 5.4

specifiers:
  a: ^2.0.0

dependencies:
  a: 2.0.0_peer@1.0.0

packages:

  /a/2.0.0_peer@1.0.0:
    resolution: {integrity: sha512-x}
    dependencies:
      '@scope/b': 1.0.0
      peer: 1.0.0
    dev: false

  /@scope/b/1.0.0:
    resolution: {integrity: sha512-x}
    dev: false

  /peer/1.0.0:
    resolution: {integrity: sha512-x}
    dev: false
`;

describe('pnpm-lock.yaml', () => {
  it('splits package keys of every lockfile generation', () => {
    expect(parseKey('@scope/a@1.2.3(react@18.0.0)')).toEqual({ name: '@scope/a', version: '1.2.3' });
    expect(parseKey('/a@1.2.3')).toEqual({ name: 'a', version: '1.2.3' });
    expect(parseKey('/@scope/a/1.2.3_react@18.0.0')).toEqual({ name: '@scope/a', version: '1.2.3' });
  });
  it('reads v9 importers and snapshots', () => {
    const a = analyze(parsePnpmLock(PNPM_V9));
    expect(a.total).toBe(5);
    expect(a.rootSource).toBe('lockfile');
    expect(a.roots.map((i) => a.nodes[i].id).sort()).toEqual(['@scope/d@1.0.0', 'a@2.0.0', 'c@1.0.0', 'leaf@1.0.0']);
    expect(byId(a, '@scope/d@1.0.0').root?.kind).toBe('dev');
    expect(byId(a, 'leaf@1.0.0').root?.from).toEqual(['packages/local']);
    expect(byId(a, 'a@2.0.0').deps.map((i) => a.nodes[i].id).sort()).toEqual(['leaf@1.0.0', 'peer@1.0.0']);
    expect(byId(a, 'a@2.0.0').dependents.length).toBe(1); // through the alias in @scope/d
    expect(byId(a, 'a@2.0.0').exclusive).toBe(2); // a and its peer
  });
  it('reads v6 and v5 single-project lockfiles', () => {
    for (const text of [PNPM_V6, PNPM_V5]) {
      const a = analyze(parsePnpmLock(text));
      expect(a.total).toBe(3);
      expect(a.roots.map((i) => a.nodes[i].id)).toEqual(['a@2.0.0']);
      expect(byId(a, 'a@2.0.0').exclusive).toBe(3);
    }
  });
});

describe('classify', () => {
  it('detects file types by content', () => {
    expect(classify({ name: 'x', text: LOCK })).toBe('package-lock');
    expect(classify({ name: 'x', text: '{"name":"a"}' })).toBe('package-json');
    expect(classify({ name: 'x', text: YARN_V1 })).toBe('yarn-lock');
    expect(classify({ name: 'x', text: YARN_BERRY })).toBe('yarn-lock');
    expect(classify({ name: 'x', text: PNPM_V9 })).toBe('pnpm-lock');
    expect(() => classify({ name: 'x', text: 'hello' })).toThrow();
  });
});
