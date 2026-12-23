import { pathTo, type Analysis, type GraphNode } from '../lib/analyze';
import { SHARED_KEY, type TreeDatum } from '../lib/tree';
import { num, pct, plural } from './format';

interface Props {
  analysis: Analysis;
  datum: TreeDatum | null;
  removed: ReadonlySet<number>;
  onSelect: (n: GraphNode) => void;
  onToggleRemove: (n: GraphNode) => void;
}

function verdict(a: Analysis, n: GraphNode): { tone: 'good' | 'warn' | 'hard'; title: string; text: string } {
  const share = `${plural(n.exclusive, 'package')} (${pct(n.exclusive, a.total)} of the tree)`;
  if (n.root && n.dependents.length === 0) {
    return {
      tone: 'good',
      title: 'Easy to remove',
      text: `You depend on it directly and nothing else needs it. Dropping it removes ${share}.`,
    };
  }
  if (n.root) {
    return {
      tone: 'warn',
      title: 'Direct, but also needed elsewhere',
      text: `${plural(n.dependents.length, 'other package')} also ${n.dependents.length === 1 ? 'requires' : 'require'} it, so deleting it from package.json alone removes nothing. If it left the tree entirely, ${share} would go.`,
    };
  }
  if (n.dependents.length === 1) {
    return {
      tone: 'warn',
      title: 'One dependent',
      text: `Only ${a.nodes[n.dependents[0]].name} requires it. Replacing or upgrading that package could remove ${share}.`,
    };
  }
  return {
    tone: 'hard',
    title: 'Hard to remove',
    text: `${plural(n.dependents.length, 'package')} require it, reachable from ${plural(n.viaCount, 'direct dependency', 'direct dependencies')}. All of them would have to drop it to remove ${share}.`,
  };
}

function PkgList({ a, ids, onSelect }: { a: Analysis; ids: number[]; onSelect: (n: GraphNode) => void }) {
  const list = ids.map((i) => a.nodes[i]).sort((x, y) => y.exclusive - x.exclusive || x.id.localeCompare(y.id));
  return (
    <ul className="pkg-list">
      {list.slice(0, 40).map((n) => (
        <li key={n.id}>
          <button type="button" className="link" onClick={() => onSelect(n)}>
            {n.name}
          </button>
          <span className="muted"> {n.version}</span>
        </li>
      ))}
      {list.length > 40 && <li className="muted">…and {num(list.length - 40)} more</li>}
    </ul>
  );
}

export function Details({ analysis: a, datum, removed, onSelect, onToggleRemove }: Props) {
  if (!datum || (!datum.node && datum.key !== SHARED_KEY)) {
    return (
      <aside className="details">
        <h2>Details</h2>
        <p className="muted">Select a package in the chart or the table to see why it is in the tree and what removing it would save.</p>
      </aside>
    );
  }
  if (!datum.node) {
    return (
      <aside className="details">
        <h2>Shared packages</h2>
        <p>
          {plural(datum.size, 'package')} ({pct(datum.size, a.total)}) are needed by more than one of your direct
          dependencies. Removing a single direct dependency does not remove them.
        </p>
      </aside>
    );
  }
  const n = datum.node;
  const v = verdict(a, n);
  const path = pathTo(a, n.idx);
  return (
    <aside className="details">
      <h2 className="pkg-title">
        {n.name} <span className="muted">{n.version}</span>
      </h2>
      <a className="muted small" href={`https://www.npmjs.com/package/${n.name}`} target="_blank" rel="noreferrer">
        View on npm ↗
      </a>
      <div className={`verdict ${v.tone}`}>
        <strong>
          <span aria-hidden="true">{v.tone === 'good' ? '✓' : v.tone === 'warn' ? '!' : '✕'}</span> {v.title}
        </strong>
        <p>{v.text}</p>
      </div>
      <dl className="facts">
        <div>
          <dt>Removes</dt>
          <dd>{num(n.exclusive)}</dd>
        </div>
        <div>
          <dt>Pulls in</dt>
          <dd>{num(n.transitive)}</dd>
        </div>
        <div>
          <dt>Required by</dt>
          <dd>{num(n.dependents.length)}</dd>
        </div>
      </dl>
      <label className="simulate">
        <input type="checkbox" checked={removed.has(n.idx)} onChange={() => onToggleRemove(n)} /> Include in removal simulation
      </label>
      <h3>Why is it here?</h3>
      <ol className="path">
        <li>{a.projectName ?? 'project'}</li>
        {path.map((p) => (
          <li key={p.id}>
            <button type="button" className="link" onClick={() => onSelect(p)}>
              {p.name}
            </button>
          </li>
        ))}
      </ol>
      {n.root && n.root.from.length > 0 && <p className="muted small">Declared by {n.root.from.join(', ')}</p>}
      {n.dependents.length > 0 && (
        <>
          <h3>Required by ({num(n.dependents.length)})</h3>
          <PkgList a={a} ids={n.dependents} onSelect={onSelect} />
        </>
      )}
      {n.deps.length > 0 && (
        <>
          <h3>Depends on ({num(n.deps.length)})</h3>
          <PkgList a={a} ids={n.deps} onSelect={onSelect} />
        </>
      )}
    </aside>
  );
}
