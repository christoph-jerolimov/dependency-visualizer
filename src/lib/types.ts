/** How a package is referenced from the project's own package.json. */
export type DepKind = 'prod' | 'dev' | 'optional' | 'peer' | 'direct' | 'inferred';

export interface PkgNode {
  /** name@version */
  id: string;
  name: string;
  version: string;
  /** ids of the packages this one depends on */
  deps: string[];
}

export interface RootRef {
  id: string;
  kind: DepKind;
  /** workspace that declares the dependency, if not the root project */
  from?: string;
}

export interface ParsedLock {
  format: string;
  projectName?: string;
  packages: Map<string, PkgNode>;
  /** Entry points, or null when the lockfile format doesn't record them. */
  roots: RootRef[] | null;
  /** Resolve a package.json entry (name + range) to a package id. */
  resolve(name: string, range: string): string | undefined;
}

export interface PackageJsonInfo {
  name?: string;
  deps: { name: string; range: string; kind: DepKind }[];
}

export interface InputFile {
  name: string;
  text: string;
}
