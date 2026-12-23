import { useCallback, useMemo, useState, type MouseEvent } from 'react';
import { Chart, type ChartType } from './components/Charts';
import { Details } from './components/Details';
import { DropZone } from './components/DropZone';
import { CATEGORY_LABEL, num, pct, plural } from './components/format';
import { Ranking } from './components/Ranking';
import { analyze, simulateRemoval, type Analysis, type GraphNode } from './lib/analyze';
import { classify, parseLock, parsePackageJson, type FileType } from './lib/parse';
import { buildTree, ROOT_KEY, type TreeDatum, type TreeMode } from './lib/tree';
import type { InputFile } from './lib/types';

interface LockInput extends InputFile {
  type: FileType;
}

export function App() {
  const [lock, setLock] = useState<LockInput | null>(null);
  const [pjs, setPjs] = useState<InputFile[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((files: InputFile[]) => {
    try {
      let nextLock: LockInput | null = null;
      const nextPjs: InputFile[] = [];
      for (const f of files) {
        const type = classify(f);
        if (type === 'package-json') nextPjs.push(f);
        else nextLock = { ...f, type };
      }
      if (nextLock) {
        analyze(parseLock(nextLock, nextLock.type)); // fail early with a readable message
        setLock(nextLock);
        setPjs(nextPjs);
      } else {
        setPjs((cur) => [...cur.filter((c) => !nextPjs.some((n) => n.text === c.text)), ...nextPjs]);
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const onFiles = useCallback(
    async (files: File[]) => {
      const read = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
      load(read);
    },
    [load],
  );

  const loadExample = async () => {
    const [lockText, pjText] = await Promise.all([
      import('../package-lock.json?raw').then((m) => m.default),
      import('../package.json?raw').then((m) => m.default),
    ]);
    load([
      { name: 'package-lock.json', text: lockText },
      { name: 'package.json', text: pjText },
    ]);
  };

  const analysis = useMemo(() => {
    if (!lock) return null;
    return analyze(
      parseLock(lock, lock.type),
      pjs.map((p) => parsePackageJson(p.text)),
    );
  }, [lock, pjs]);

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>Dependency Visualizer</h1>
          <p className="muted">
            See which dependencies drag in the most nested dependencies, and which ones are worth removing.
          </p>
        </div>
        {analysis && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setLock(null);
              setPjs([]);
            }}
          >
            Start over
          </button>
        )}
      </header>

      {error && (
        <p className="banner error" role="alert">
          {error}
        </p>
      )}

      {!analysis || !lock ? (
        <>
          <DropZone onFiles={onFiles}>
            <h2>Drop your lockfile here</h2>
            <p className="muted">
              <code>package-lock.json</code>, <code>yarn.lock</code> or <code>pnpm-lock.yaml</code>, optionally together with <code>package.json</code>
            </p>
          </DropZone>
          <p className="muted center">
            Files are read in your browser and never uploaded.{' '}
            <button type="button" className="link" onClick={loadExample}>
              Try it with this site's own lockfile
            </button>
          </p>
          <section className="explain">
            <div>
              <h3>Counts packages, not bytes</h3>
              <p className="muted">Every installed package counts as one. A dependency is big when it brings many others along.</p>
            </div>
            <div>
              <h3>Finds the biggest wins</h3>
              <p className="muted">
                For each package you see how many others exist only because of it, so you know what removing it really saves.
              </p>
            </div>
            <div>
              <h3>Shows what is hard</h3>
              <p className="muted">Packages required from several places are marked: removing one dependent does not remove them.</p>
            </div>
          </section>
        </>
      ) : (
        <Workbench
          key={`${lock.name}:${lock.text.length}:${pjs.length}`}
          analysis={analysis}
          files={[lock, ...pjs]}
          onFiles={onFiles}
        />
      )}
    </div>
  );
}

interface Tip {
  datum: TreeDatum;
  x: number;
  y: number;
}

const MODES: { key: TreeMode; label: string; hint: string }[] = [
  {
    key: 'exclusive',
    label: 'Removal win',
    hint: 'Each package sits under the one package whose removal would remove it too. Size = packages you get rid of.',
  },
  {
    key: 'path',
    label: 'First path',
    hint: 'Each package sits under the first dependency that pulls it in (shortest path), like a deduplicated npm ls.',
  },
];

function Workbench({ analysis: a, files, onFiles }: { analysis: Analysis; files: InputFile[]; onFiles: (f: File[]) => void }) {
  const [chartType, setChartType] = useState<ChartType>('sunburst');
  const [mode, setMode] = useState<TreeMode>('exclusive');
  const [focusKey, setFocusKey] = useState(ROOT_KEY);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<number>>(new Set());
  const [tip, setTip] = useState<Tip | null>(null);

  const tree = useMemo(() => buildTree(a, mode), [a, mode]);
  const focus = tree.byKey.get(focusKey) ?? tree.root;
  const selected = selectedKey ? (tree.byKey.get(selectedKey) ?? null) : null;

  const pick = useCallback((d: TreeDatum) => {
    setSelectedKey(d.key);
    setFocusKey((d.children.length ? d : (d.parent ?? d)).key);
    setTip(null);
  }, []);
  const selectNode = useCallback((n: GraphNode) => pick(tree.byKey.get(n.id)!), [pick, tree]);
  const zoomOut = useCallback(() => setFocusKey(focus.parent?.key ?? ROOT_KEY), [focus]);
  const hover = useCallback((d: TreeDatum | null, e?: MouseEvent) => {
    setTip(d && e ? { datum: d, x: e.clientX, y: e.clientY } : null);
  }, []);
  const toggleRemove = useCallback((n: GraphNode) => {
    setRemoved((cur) => {
      const next = new Set(cur);
      if (!next.delete(n.idx)) next.add(n.idx);
      return next;
    });
  }, []);

  const crumbs: TreeDatum[] = [];
  for (let d: TreeDatum | undefined = focus; d; d = d.parent) crumbs.unshift(d);

  const stats = useMemo(() => {
    const dev = a.roots.filter((r) => a.nodes[r].root!.kind === 'dev').length;
    const shared = a.total - a.roots.reduce((s, r) => s + a.nodes[r].exclusive, 0);
    const wins = a.roots
      .map((r) => a.nodes[r])
      .filter((n) => n.dependents.length === 0 && n.exclusive > 1)
      .sort((x, y) => y.exclusive - x.exclusive)
      .slice(0, 6);
    return { dev, shared, wins };
  }, [a]);
  const saved = useMemo(() => simulateRemoval(a, removed), [a, removed]);

  return (
    <>
      <DropZone onFiles={onFiles} compact>
        <span className="muted">
          {a.format} · {files.map((f) => f.name).join(' + ')} · drop a <code>package.json</code> to refine entry points
        </span>
      </DropZone>

      {a.rootSource === 'inferred' ? (
        <p className="banner">
          This lockfile does not record which packages you depend on directly. Entry points were guessed as the packages
          nothing else depends on. <strong>Add your package.json</strong> for exact results.
        </p>
      ) : (
        a.inferredRoots > 0 && (
          <p className="banner">
            {plural(a.inferredRoots, 'package')} could not be reached from the known entry points and{' '}
            {a.inferredRoots === 1 ? 'is' : 'are'} shown as top-level too. In a monorepo, add the workspace package.json files as
            well.
          </p>
        )
      )}

      <section className="tiles">
        <Tile label="Packages" value={num(a.total)} note="in the dependency tree" />
        <Tile label="Direct dependencies" value={num(a.roots.length)} note={stats.dev ? `${num(stats.dev)} of them dev only` : 'declared by the project'} />
        <Tile label="Shared packages" value={pct(stats.shared, a.total)} note={`${num(stats.shared)} needed by 2+ direct dependencies`} />
        <Tile label="Deepest chain" value={num(a.maxDepth)} note="levels of nesting" />
        <Tile label="Duplicated" value={num(a.multiVersion)} note="packages in several versions" />
      </section>

      {stats.wins.length > 0 && (
        <section className="card">
          <h2>Biggest wins</h2>
          <p className="muted">
            Direct dependencies nothing else needs, ranked by how many packages disappear with them.
          </p>
          <ol className="wins">
            {stats.wins.map((n) => (
              <li key={n.id}>
                <button type="button" className="link" onClick={() => selectNode(n)}>
                  {n.name}
                </button>
                <span className="win-track">
                  <span className="win-bar" style={{ width: `${(n.exclusive / stats.wins[0].exclusive) * 100}%` }} />
                </span>
                <span className="win-value">
                  {num(n.exclusive)} <span className="muted">packages · {pct(n.exclusive, a.total)}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {removed.size > 0 && (
        <section className="simulation" aria-live="polite">
          <div>
            <strong>
              Removing {plural(removed.size, 'selected package')} drops {num(saved)} of {num(a.total)} packages (
              {pct(saved, a.total)})
            </strong>
            <div className="chips">
              {[...removed].map((i) => (
                <button key={i} type="button" className="chip" onClick={() => toggleRemove(a.nodes[i])} title="Remove from simulation">
                  {a.nodes[i].name} <span aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setRemoved(new Set())}>
            Clear
          </button>
        </section>
      )}

      <section className="card workbench">
        <div className="chart-col">
          <div className="card-head">
            <div className="segmented" role="group" aria-label="Chart type">
              {(['sunburst', 'treemap', 'flame'] as const).map((t) => (
                <button key={t} type="button" aria-pressed={chartType === t} onClick={() => setChartType(t)}>
                  {t === 'sunburst' ? 'Sunburst' : t === 'treemap' ? 'Treemap' : 'Flame graph'}
                </button>
              ))}
            </div>
            <div className="segmented" role="group" aria-label="Tree layout">
              {MODES.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  title={m.hint}
                  aria-pressed={mode === m.key}
                  onClick={() => {
                    setMode(m.key);
                    setFocusKey(ROOT_KEY);
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <p className="muted small">{MODES.find((m) => m.key === mode)!.hint} Click a package to zoom in.</p>
          <nav className="crumbs" aria-label="Zoom path">
            {crumbs.map((d, i) => (
              <span key={d.key}>
                {i > 0 && <span className="muted"> › </span>}
                {i < crumbs.length - 1 ? (
                  <button type="button" className="link" onClick={() => setFocusKey(d.key)}>
                    {d.label}
                  </button>
                ) : (
                  <strong>{d.label}</strong>
                )}
              </span>
            ))}
            <span className="muted"> · {plural(focus.size, 'package')}</span>
          </nav>
          <Chart type={chartType} focus={focus} selectedKey={selectedKey} onHover={hover} onPick={pick} onZoomOut={zoomOut} />
          <ul className="legend">
            {(['direct', 'dev', 'single', 'shared'] as const).map((c) => (
              <li key={c}>
                <span className={`swatch cat-${c}`} />
                {CATEGORY_LABEL[c]}
              </li>
            ))}
          </ul>
        </div>
        <Details analysis={a} datum={selected} removed={removed} onSelect={selectNode} onToggleRemove={toggleRemove} />
      </section>

      <Ranking analysis={a} selectedKey={selectedKey} removed={removed} onSelect={selectNode} onToggleRemove={toggleRemove} />

      {tip && <Tooltip tip={tip} total={a.total} />}
    </>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      <div className="muted small">{note}</div>
    </div>
  );
}

function Tooltip({ tip, total }: { tip: Tip; total: number }) {
  const { datum: d } = tip;
  const left = tip.x > window.innerWidth - 300;
  const up = tip.y > window.innerHeight - 160;
  return (
    <div
      className="tooltip"
      style={{
        left: left ? undefined : tip.x + 14,
        right: left ? window.innerWidth - tip.x + 14 : undefined,
        top: up ? undefined : tip.y + 14,
        bottom: up ? window.innerHeight - tip.y + 14 : undefined,
      }}
    >
      <strong>{d.label}</strong>
      {d.node && <span className="muted"> {d.node.version}</span>}
      {d.node ? (
        <>
          <div className="tip-cat">
            <span className={`swatch cat-${d.category}`} />
            {CATEGORY_LABEL[d.category]}
          </div>
          <dl>
            <dt>Removes</dt>
            <dd>
              {num(d.node.exclusive)} · {pct(d.node.exclusive, total)}
            </dd>
            <dt>Pulls in</dt>
            <dd>{num(d.node.transitive)}</dd>
            <dt>Required by</dt>
            <dd>{num(d.node.dependents.length)}</dd>
          </dl>
        </>
      ) : (
        <div className="muted">
          {plural(d.size, 'package')} · {pct(d.size, total)}
        </div>
      )}
    </div>
  );
}
