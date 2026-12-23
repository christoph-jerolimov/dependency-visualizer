import { useMemo, useState } from 'react';
import { categoryOf, type Analysis, type GraphNode } from '../lib/analyze';
import { CATEGORY_LABEL, num, pct } from './format';

type SortKey = 'exclusive' | 'transitive' | 'dependents' | 'name';
type Filter = 'all' | 'direct' | 'transitive';

interface Props {
  analysis: Analysis;
  selectedKey: string | null;
  removed: ReadonlySet<number>;
  onSelect: (n: GraphNode) => void;
  onToggleRemove: (n: GraphNode) => void;
}

const COLUMNS: { key: SortKey; label: string; hint: string; numeric?: boolean }[] = [
  { key: 'name', label: 'Package', hint: 'Package name and version' },
  { key: 'exclusive', label: 'Removes', hint: 'Packages that exist only because of this one (itself included). This is the win if it goes away.', numeric: true },
  { key: 'transitive', label: 'Pulls in', hint: 'All nested dependencies (itself included), whether shared with others or not.', numeric: true },
  { key: 'dependents', label: 'Required by', hint: 'How many packages depend on it directly. More dependents = harder to remove.', numeric: true },
];

export function Ranking({ analysis, selectedKey, removed, onSelect, onToggleRemove }: Props) {
  const [sort, setSort] = useState<SortKey>('exclusive');
  const [asc, setAsc] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = analysis.nodes.filter(
      (n) => (filter === 'all' || (filter === 'direct') === !!n.root) && (!q || n.id.toLowerCase().includes(q)),
    );
    const dir = asc ? 1 : -1;
    const value = (n: GraphNode) => (sort === 'dependents' ? n.dependents.length : sort === 'name' ? 0 : n[sort]);
    list.sort(
      (a, b) =>
        (sort === 'name' ? dir * a.id.localeCompare(b.id) : dir * (value(a) - value(b))) ||
        b.exclusive - a.exclusive ||
        a.dependents.length - b.dependents.length ||
        a.id.localeCompare(b.id),
    );
    return list;
  }, [analysis, sort, asc, filter, query]);

  const max = Math.max(1, ...analysis.nodes.map((n) => n.exclusive));
  const setSortKey = (key: SortKey) => {
    if (key === sort) setAsc(!asc);
    else {
      setSort(key);
      setAsc(key === 'name' || key === 'dependents');
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>All packages</h2>
          <p className="muted">
            Sorted by what removing a package would save. Tick packages to simulate removing several at once.
          </p>
        </div>
        <div className="controls">
          <div className="segmented" role="group" aria-label="Filter packages">
            {(['all', 'direct', 'transitive'] as const).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'direct' ? 'Direct' : 'Transitive'}
              </button>
            ))}
          </div>
          <input
            type="search"
            placeholder="Filter by name…"
            aria-label="Filter by name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="check" title="Simulate removal">
                <span className="sr-only">Simulate removal</span>
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} className={c.numeric ? 'numeric' : ''} title={c.hint} aria-sort={sort === c.key ? (asc ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => setSortKey(c.key)}>
                    {c.label}
                    <span aria-hidden="true">{sort === c.key ? (asc ? ' ↑' : ' ↓') : ''}</span>
                  </button>
                </th>
              ))}
              <th title="How the package gets into the tree">Comes from</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((n) => {
              const cat = categoryOf(n);
              return (
                <tr key={n.id} className={selectedKey === n.id ? 'selected' : ''} onClick={() => onSelect(n)}>
                  <td className="check" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={`Simulate removing ${n.id}`}
                      checked={removed.has(n.idx)}
                      onChange={() => onToggleRemove(n)}
                    />
                  </td>
                  <td>
                    <span className={`swatch cat-${cat}`} title={CATEGORY_LABEL[cat]} />
                    <button type="button" className="link" onClick={() => onSelect(n)}>
                      {n.name}
                    </button>
                    <span className="muted"> {n.version}</span>
                  </td>
                  <td className="numeric bar-cell">
                    <span className="bar" style={{ width: `${(n.exclusive / max) * 100}%` }} />
                    <span className="bar-value">
                      {num(n.exclusive)} <span className="muted">{pct(n.exclusive, analysis.total)}</span>
                    </span>
                  </td>
                  <td className="numeric">{num(n.transitive)}</td>
                  <td className="numeric">{n.dependents.length === 0 ? '—' : num(n.dependents.length)}</td>
                  <td className="muted">{origin(analysis, n)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <p className="muted empty">No packages match.</p>}
      </div>
      {rows.length > limit && (
        <button type="button" className="btn more" onClick={() => setLimit(limit + 200)}>
          Show more ({num(rows.length - limit)} remaining)
        </button>
      )}
    </section>
  );
}

export function origin(a: Analysis, n: GraphNode): string {
  if (n.root) {
    const where = n.root.kind === 'inferred' ? 'top level (inferred)' : n.root.kind === 'dev' ? 'devDependencies' : n.root.kind === 'direct' ? 'direct dependency' : n.root.kind === 'prod' ? 'dependencies' : `${n.root.kind}Dependencies`;
    return n.dependents.length ? `${where} + ${n.dependents.length} other` : where;
  }
  const names = n.viaSample.map((i) => a.nodes[i].name);
  return `via ${names.slice(0, 2).join(', ')}${n.viaCount > 2 ? ` +${n.viaCount - 2} more` : ''}`;
}
