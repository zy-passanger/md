import React, { useMemo, useState } from 'react';
import type { KnowledgeBaseGraphData } from '../types/editor';

interface KnowledgeGraphViewProps {
  graph: KnowledgeBaseGraphData;
  onOpenNode: (filePath: string) => void;
}

type LayoutNode = {
  id: string;
  path: string;
  title: string;
  degree: number;
  tags: string[];
  x: number;
  y: number;
};

const WIDTH = 680;
const HEIGHT = 360;

const computeForceLayout = (graph: KnowledgeBaseGraphData): LayoutNode[] => {
  const n = graph.nodes.length;
  if (n === 0) return [];

  const nodes: LayoutNode[] = graph.nodes.map((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, n);
    const radius = Math.min(WIDTH, HEIGHT) * (n <= 4 ? 0.25 : 0.34);
    return {
      id: node.id,
      path: node.path,
      title: node.title,
      degree: node.degree,
      tags: node.tags,
      x: WIDTH / 2 + Math.cos(angle) * radius,
      y: HEIGHT / 2 + Math.sin(angle) * radius,
    };
  });

  if (n === 1) {
    nodes[0].x = WIDTH / 2;
    nodes[0].y = HEIGHT / 2;
    return nodes;
  }

  const byId = new Map(nodes.map((item) => [item.id, item]));
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const idxMap = new Map(nodes.map((item, i) => [item.id, i]));

  const area = WIDTH * HEIGHT;
  const k = Math.sqrt(area / Math.max(1, n)) * 0.65;

  for (let iter = 0; iter < 75; iter += 1) {
    vx.fill(0);
    vy.fill(0);

    // Pairwise repulsion
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = nodes[i].x - nodes[j].x || 0.1;
        const dy = nodes[i].y - nodes[j].y || 0.1;
        const dist = Math.max(18, Math.hypot(dx, dy));
        const force = (k * k) / dist;
        const fx = (dx / dist) * force * 0.35;
        const fy = (dy / dist) * force * 0.35;
        vx[i] += fx;
        vy[i] += fy;
        vx[j] -= fx;
        vy[j] -= fy;
      }
    }

    // Spring attraction along edges
    for (const edge of graph.edges) {
      const si = idxMap.get(edge.source);
      const ti = idxMap.get(edge.target);
      if (si === undefined || ti === undefined) continue;
      const a = byId.get(edge.source)!;
      const b = byId.get(edge.target)!;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const strength = edge.kind === 'wiki' ? 0.08 : 0.035;
      const fx = (dx / dist) * (dist - k * 0.7) * strength;
      const fy = (dy / dist) * (dist - k * 0.7) * strength;
      vx[si] -= fx;
      vy[si] -= fy;
      vx[ti] += fx;
      vy[ti] += fy;
    }

    // Gentle center gravity + temperature damping
    const cooling = 1 - iter / 85;
    for (let i = 0; i < n; i += 1) {
      vx[i] += (WIDTH / 2 - nodes[i].x) * 0.035;
      vy[i] += (HEIGHT / 2 - nodes[i].y) * 0.035;
      const stepX = Math.max(-18, Math.min(18, vx[i] * 0.18 * cooling));
      const stepY = Math.max(-18, Math.min(18, vy[i] * 0.18 * cooling));
      nodes[i].x = Math.max(54, Math.min(WIDTH - 54, nodes[i].x + stepX));
      nodes[i].y = Math.max(36, Math.min(HEIGHT - 36, nodes[i].y + stepY));
    }
  }

  return nodes;
};

export const KnowledgeGraphView: React.FC<KnowledgeGraphViewProps> = React.memo(({ graph, onOpenNode }) => {
  const [showTagEdges, setShowTagEdges] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const visibleEdges = useMemo(
    () => (showTagEdges ? graph.edges : graph.edges.filter((e) => e.kind === 'wiki')),
    [graph.edges, showTagEdges]
  );

  const layoutNodes = useMemo(
    () => computeForceLayout({ nodes: graph.nodes, edges: visibleEdges }),
    [graph.nodes, visibleEdges]
  );

  const nodeMap = useMemo(() => new Map(layoutNodes.map((n) => [n.id, n])), [layoutNodes]);

  const connectedSet = useMemo(() => {
    if (!hoveredId) return null;
    const set = new Set<string>([hoveredId]);
    for (const edge of visibleEdges) {
      if (edge.source === hoveredId) set.add(edge.target);
      if (edge.target === hoveredId) set.add(edge.source);
    }
    return set;
  }, [hoveredId, visibleEdges]);

  if (layoutNodes.length === 0) {
    return (
      <div className="kb-graph-empty" data-testid="kb-graph-view">
        暂无文档
      </div>
    );
  }

  return (
    <div className="kb-graph-container" data-testid="kb-graph-view">
      <div className="kb-graph-toolbar">
        <span className="pref-hint">
          {layoutNodes.length} 节点 · {visibleEdges.length} 关联
        </span>
        <label className="kb-graph-checkbox">
          <input
            type="checkbox"
            checked={showTagEdges}
            onChange={(e) => setShowTagEdges(e.target.checked)}
          />
          显示标签关联
        </label>
      </div>

      <svg className="kb-graph-svg" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="知识库关系图谱">
        <g>
          {visibleEdges.map((edge, idx) => {
            const s = nodeMap.get(edge.source);
            const t = nodeMap.get(edge.target);
            if (!s || !t) return null;
            const dimmed = connectedSet && (!connectedSet.has(edge.source) || !connectedSet.has(edge.target));
            return (
              <line
                key={`${edge.source}-${edge.target}-${idx}`}
                x1={s.x}
                y1={s.y}
                x2={t.x}
                y2={t.y}
                className={`kb-graph-edge ${edge.kind === 'wiki' ? 'is-wiki' : 'is-tag'} ${dimmed ? 'is-dimmed' : ''}`}
              />
            );
          })}
        </g>
        <g>
          {layoutNodes.map((node) => {
            const r = Math.min(14, 6 + node.degree * 1.4);
            const dimmed = connectedSet && !connectedSet.has(node.id);
            const active = hoveredId === node.id;
            const shortTitle = node.title.length > 14 ? `${node.title.slice(0, 13)}…` : node.title;
            return (
              <g
                key={node.id}
                className={`kb-graph-node ${dimmed ? 'is-dimmed' : ''} ${active ? 'is-active' : ''}`}
                data-testid="kb-graph-node"
                transform={`translate(${node.x}, ${node.y})`}
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onOpenNode(node.path)}
              >
                <circle r={r} />
                <text y={r + 13} textAnchor="middle">
                  {shortTitle}
                </text>
                <title>
                  {node.title}
                  {node.tags.length > 0 ? `\n标签: ${node.tags.map((t) => `#${t}`).join(' ')}` : ''}
                  {`\n${node.path}`}
                </title>
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
});

KnowledgeGraphView.displayName = 'KnowledgeGraphView';
