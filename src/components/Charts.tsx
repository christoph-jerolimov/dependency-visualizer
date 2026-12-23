import { hierarchy, partition, treemap, type HierarchyRectangularNode } from 'd3-hierarchy';
import { arc as d3arc } from 'd3-shape';
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { prune, type Pruned, type TreeDatum } from '../lib/tree';
import { fit, num } from './format';

export type ChartType = 'sunburst' | 'treemap' | 'flame';

export interface ChartProps {
  focus: TreeDatum;
  selectedKey: string | null;
  onHover: (d: TreeDatum | null, e?: MouseEvent) => void;
  onPick: (d: TreeDatum) => void;
  onZoomOut: () => void;
}

type RNode = HierarchyRectangularNode<Pruned>;

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const build = (focus: TreeDatum, depth: number) =>
  hierarchy(prune(focus, depth))
    .sum((d) => d.value)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

function markProps(n: RNode, p: ChartProps) {
  const d = n.data.datum;
  return {
    className: `mark cat-${d.category}${p.selectedKey === d.key ? ' selected' : ''}`,
    onMouseMove: (e: MouseEvent) => p.onHover(d, e),
    onMouseLeave: () => p.onHover(null),
    onClick: () => p.onPick(d),
  };
}

const Sunburst = memo(function Sunburst(p: ChartProps & { width: number }) {
  const size = Math.max(320, Math.min(p.width, 620));
  const R = size / 2 - 4;
  const nodes = useMemo(() => {
    const root = partition<Pruned>().size([2 * Math.PI, R])(build(p.focus, 6));
    // Compressed radius: inner rings (the big decisions) get more room than the sparse outer ones.
    const scale = (y: number) => R * Math.pow(y / R, 0.75);
    return root
      .descendants()
      .filter((n) => n.depth > 0 && n.x1 - n.x0 > 0.004)
      .map((n) => Object.assign(n, { y0: scale(n.y0), y1: scale(n.y1) }));
  }, [p.focus, R]);
  const arc = useMemo(
    () =>
      d3arc<RNode>()
        .startAngle((n) => n.x0)
        .endAngle((n) => n.x1)
        .innerRadius((n) => n.y0)
        .outerRadius((n) => n.y1 - 2)
        .padAngle(0.006)
        .padRadius(R / 3),
    [R],
  );
  const inner = nodes[0]?.y0 ?? R / 3;
  return (
    <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="img" aria-label="Sunburst chart of the dependency tree">
      {nodes.map((n) => (
        <path key={n.data.datum.key} d={arc(n) ?? undefined} {...markProps(n, p)} />
      ))}
      {nodes.map((n) => {
        const a = (n.x0 + n.x1) / 2;
        const r = (n.y0 + n.y1) / 2;
        const label = (n.x1 - n.x0) * r > 12 ? fit(n.data.datum.label, n.y1 - n.y0 - 8) : '';
        if (!label) return null;
        return (
          <text
            key={n.data.datum.key}
            className={`mark-label lc-${n.data.datum.category}`}
            textAnchor="middle"
            dy="0.35em"
            transform={`rotate(${(a * 180) / Math.PI - 90}) translate(${r},0) rotate(${a > Math.PI ? 180 : 0})`}
          >
            {label}
          </text>
        );
      })}
      <g className={`center${p.focus.parent ? ' clickable' : ''}`} onClick={p.focus.parent ? p.onZoomOut : undefined}>
        <circle r={inner - 4} />
        <text className="center-value" textAnchor="middle" dy="-0.1em">
          {num(p.focus.size)}
        </text>
        <text className="center-label" textAnchor="middle" dy="1.5em">
          {fit(p.focus.node ? p.focus.label : 'packages', inner * 2 - 24)}
        </text>
        {p.focus.parent && (
          <text className="center-label" textAnchor="middle" dy="3.1em">
            ↑ zoom out
          </text>
        )}
      </g>
    </svg>
  );
});

const Treemap = memo(function Treemap(p: ChartProps & { width: number }) {
  const W = Math.max(320, p.width);
  const H = 560;
  const nodes = useMemo(() => {
    const root = treemap<Pruned>()
      .size([W, H])
      .paddingOuter(0)
      .paddingInner(2)
      .paddingTop((n) => (n.depth === 1 ? 20 : 0))
      .round(true)(build(p.focus, 2));
    return root.descendants().filter((n) => n.depth > 0 && n.x1 - n.x0 >= 2 && n.y1 - n.y0 >= 2);
  }, [p.focus, W]);
  return (
    <svg width={W} height={H} role="img" aria-label="Treemap of the dependency tree">
      {nodes.map((n) => {
        const d = n.data.datum;
        const w = n.x1 - n.x0;
        const h = n.y1 - n.y0;
        const header = n.depth === 1 && !!n.children;
        const label = h >= 16 ? fit(`${d.label}${w > 120 ? ` · ${num(n.value ?? 0)}` : ''}`, w - 10) : '';
        return (
          <g key={d.key} transform={`translate(${n.x0},${n.y0})`}>
            <rect width={w} height={h} rx={2} {...markProps(n, p)} className={`${markProps(n, p).className}${header ? ' frame' : ''}`} />
            {label && (
              <text className={`mark-label lc-${d.category}${header ? ' strong' : ''}`} x={5} y={14}>
                {label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

const ROW = 24;

const Flame = memo(function Flame(p: ChartProps & { width: number }) {
  const W = Math.max(320, p.width);
  const { nodes, H } = useMemo(() => {
    const h = build(p.focus, 40);
    const height = (h.height + 1) * ROW;
    const root = partition<Pruned>().size([W, height])(h);
    return { nodes: root.descendants().filter((n) => n.x1 - n.x0 >= 1.5), H: height };
  }, [p.focus, W]);
  return (
    <svg width={W} height={H} role="img" aria-label="Flame graph of the dependency tree">
      {nodes.map((n) => {
        const d = n.data.datum;
        const w = Math.max(1, n.x1 - n.x0 - 2);
        const label = fit(w > 110 ? `${d.label} · ${num(n.value ?? 0)}` : d.label, w - 8);
        return (
          <g key={d.key} transform={`translate(${n.x0},${n.y0})`}>
            <rect width={w} height={ROW - 2} rx={2} {...markProps(n, p)} />
            {label && (
              <text className={`mark-label lc-${d.category}`} x={4} y={15}>
                {label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

export function Chart({ type, ...props }: ChartProps & { type: ChartType }) {
  const [ref, width] = useWidth();
  return (
    <div ref={ref} className={`chart chart-${type}`}>
      {width > 0 && type === 'sunburst' && <Sunburst {...props} width={width} />}
      {width > 0 && type === 'treemap' && <Treemap {...props} width={width} />}
      {width > 0 && type === 'flame' && <Flame {...props} width={width} />}
    </div>
  );
}
