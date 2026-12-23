import { parsePackageLock } from './packageLock';
import { parseYarnLock } from './yarnLock';
import type { DepKind, InputFile, PackageJsonInfo, ParsedLock } from './types';

export type FileType = 'package-lock' | 'yarn-lock' | 'package-json';

export function classify(file: InputFile): FileType {
  const text = file.text.trimStart();
  if (text.startsWith('{')) {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`${file.name} is not valid JSON.`);
    }
    return 'lockfileVersion' in json ? 'package-lock' : 'package-json';
  }
  if (/^lockfileVersion:/m.test(text) && /^(packages|importers):/m.test(text)) {
    throw new Error('pnpm-lock.yaml is not supported yet. Use a package-lock.json or yarn.lock.');
  }
  if (text.includes('# yarn lockfile') || text.includes('__metadata:') || /^"?[^\s"]+@[^\n]*:\s*$/m.test(text)) {
    return 'yarn-lock';
  }
  throw new Error(`${file.name} doesn't look like a package-lock.json, yarn.lock or package.json.`);
}

export function parseLock(file: InputFile, type: FileType): ParsedLock {
  return type === 'package-lock' ? parsePackageLock(file.text) : parseYarnLock(file.text);
}

export function parsePackageJson(text: string): PackageJsonInfo {
  const json = JSON.parse(text);
  const deps: PackageJsonInfo['deps'] = [];
  const groups: [DepKind, string][] = [
    ['prod', 'dependencies'],
    ['optional', 'optionalDependencies'],
    ['dev', 'devDependencies'],
  ];
  for (const [kind, field] of groups) {
    for (const [name, range] of Object.entries(json[field] ?? {})) {
      deps.push({ name, range: String(range), kind });
    }
  }
  return { name: typeof json.name === 'string' ? json.name : undefined, deps };
}
