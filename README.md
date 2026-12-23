# Dependency Visualizer

**Live site: https://christoph-jerolimov.github.io/dependency-visualizer/**

A static website that turns a `package-lock.json`, `yarn.lock` or `pnpm-lock.yaml` into a picture of your
dependency tree and answers one question: **which dependency should I remove to get rid of the
most nested dependencies?**

It counts packages, not bytes. Everything runs in the browser; files are never uploaded.

## Using it

Drop (or select) a lockfile. Optionally add `package.json` in the same drop or later.

| File | Entry points (your direct dependencies) |
| --- | --- |
| `package-lock.json` v2 / v3 | Read from the lockfile, including workspaces. `package.json` not needed. |
| `pnpm-lock.yaml` (v5, v6, v9) | Read from the lockfile, including workspaces. `package.json` not needed. |
| `yarn.lock` (Yarn 2+ / Berry) | Read from the lockfile. `package.json` only adds the dependency / devDependency split. |
| `yarn.lock` v1, `package-lock.json` v1 | **Not in the lockfile.** Without `package.json` they are guessed as "packages nothing else depends on", which misses direct dependencies that something else needs too. Add `package.json` (and workspace `package.json` files in a monorepo) for exact results. |

## What the numbers mean

- **Removes** – packages that exist *only* because of this one (itself included). This is the
  size of its subtree in the [dominator tree](https://en.wikipedia.org/wiki/Dominator_(graph_theory))
  of the dependency graph, and it is the real win if the package goes away.
- **Pulls in** – everything the package depends on transitively, shared or not.
- **Required by** – how many packages depend on it directly. More dependents means harder to remove.
- **Shared packages** – packages needed by two or more direct dependencies; removing one of them
  does not remove these.

The charts (sunburst, treemap, flame graph) show every package exactly once, in one of two layouts:

- **Removal win** – each package sits under the package whose removal would remove it too.
- **First path** – each package sits under the first dependency that pulls it in, like a deduplicated `npm ls`.

Tick packages in the table to simulate removing several at once.

Note: for `package-lock.json` and `pnpm-lock.yaml`, peer dependencies count as edges because
npm and pnpm install and record them. Yarn lockfiles do not record resolved peers, so numbers can
differ slightly between package managers.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```

## Related tools

This site counts packages. If you care about install or bundle size instead, try:

- [pkg-size.dev](https://pkg-size.dev) – install size of an npm package and its dependencies
- [Bundlephobia](https://bundlephobia.com/) – cost of adding an npm package to your bundle
- [npmgraph](https://npmgraph.js.org/) – dependency graph of a published npm package
