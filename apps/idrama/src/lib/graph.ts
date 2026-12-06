import type { StoryNode, StoryProject, VariableEffect } from '../types';

export type OutgoingKind =
  | 'choice'
  | 'investigation-next'
  | 'investigation-choice'
  | 'ai-outcome'
  | 'ai-fallback';

export interface OutgoingEdge {
  id: string;
  kind: OutgoingKind;
  label: string;
  targetNodeId: string;
  condition?: string;
  effects: VariableEffect[];
  isDefault?: boolean;
  rubric?: string;
}

export function getOutgoing(node: StoryNode): OutgoingEdge[] {
  if (node.type === 'ending') return [];
  if (node.type === 'video_scene') {
    return node.choices.map((c) => ({
      id: c.id,
      kind: 'choice' as const,
      label: c.label,
      targetNodeId: c.targetNodeId,
      condition: c.condition,
      effects: c.effects || [],
      isDefault: c.isDefaultOnTimeout,
    }));
  }
  if (node.type === 'investigation') {
    const edges: OutgoingEdge[] = [];
    if (node.nextNodeIdAfterInvestigation) {
      edges.push({
        id: `${node.id}-next`,
        kind: 'investigation-next',
        label: '搜证解锁',
        targetNodeId: node.nextNodeIdAfterInvestigation,
        effects: [],
      });
    }
    for (const c of node.investigationChoices || []) {
      edges.push({
        id: c.id,
        kind: 'investigation-choice',
        label: c.label,
        targetNodeId: c.targetNodeId,
        condition: c.condition,
        effects: c.effects || [],
        isDefault: c.isDefaultOnTimeout,
      });
    }
    return edges;
  }
  if (node.type === 'ai_dialogue') {
    const edges: OutgoingEdge[] = (node.outcomes || []).map((o) => ({
      id: o.id,
      kind: 'ai-outcome' as const,
      label: `AI · ${o.label}`,
      targetNodeId: o.targetNodeId,
      effects: o.effects || [],
      rubric: o.rubric,
    }));
    if (node.fallbackTargetNodeId) {
      edges.push({
        id: `${node.id}-fallback`,
        kind: 'ai-fallback',
        label: 'AI · 轮尽保底',
        targetNodeId: node.fallbackTargetNodeId,
        effects: [],
      });
    }
    return edges;
  }
  return [];
}

export function countOutgoing(node: StoryNode): number {
  return getOutgoing(node).length;
}

export function nodeTitle(project: StoryProject, id: string | undefined): string {
  if (!id) return '未绑定';
  return project.nodes.find((n) => n.id === id)?.title || '已删除节点';
}

export function findNode(project: StoryProject, id: string | undefined): StoryNode | undefined {
  if (!id) return undefined;
  return project.nodes.find((n) => n.id === id);
}

export function reachableFromEntry(project: StoryProject): Set<string> {
  const byId = new Map(project.nodes.map((n) => [n.id, n]));
  const visited = new Set<string>();
  const entry = byId.get(project.entryNodeId);
  if (!entry) return visited;
  const queue = [entry];
  while (queue.length) {
    const node = queue.shift()!;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    for (const edge of getOutgoing(node)) {
      const target = byId.get(edge.targetNodeId);
      if (target && !visited.has(target.id)) queue.push(target);
    }
  }
  return visited;
}

export function detectIncomingCounts(project: StoryProject): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const node of project.nodes) {
    for (const edge of getOutgoing(node)) {
      if (!edge.targetNodeId) continue;
      counts[edge.targetNodeId] = (counts[edge.targetNodeId] || 0) + 1;
    }
  }
  return counts;
}

interface LayoutLink {
  from: string;
  to: string;
}

/** DAG 最长路径分层 + 父节点重心法防交叉自动排版 */
export function autoLayout(project: StoryProject): Record<string, { x: number; y: number }> {
  const nodes = project.nodes;
  if (nodes.length === 0) return {};
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links: LayoutLink[] = [];
  for (const node of nodes) {
    for (const edge of getOutgoing(node)) {
      if (byId.has(edge.targetNodeId)) links.push({ from: node.id, to: edge.targetNodeId });
    }
  }
  const indegree: Record<string, number> = {};
  const outgoing: Record<string, string[]> = {};
  nodes.forEach((n) => {
    indegree[n.id] = 0;
    outgoing[n.id] = [];
  });
  for (const link of links) {
    indegree[link.to] += 1;
    outgoing[link.from].push(link.to);
  }
  const depth: Record<string, number> = {};
  nodes.forEach((n) => (depth[n.id] = 0));
  const queue: string[] = [];
  const start = byId.has(project.entryNodeId) ? project.entryNodeId : nodes[0].id;
  depth[start] = 0;
  queue.push(start);
  const visited = new Set<string>([start]);
  while (queue.length) {
    const id = queue.shift()!;
    for (const to of outgoing[id]) {
      depth[to] = Math.max(depth[to] || 0, (depth[id] || 0) + 1);
      if (!visited.has(to)) {
        visited.add(to);
        queue.push(to);
      }
    }
  }
  // 未连入主干的草稿节点排到最底部待命
  const reachable = new Set(visited);
  const layers = new Map<number, string[]>();
  let bottom = 0;
  nodes.forEach((n) => {
    if (!reachable.has(n.id)) {
      bottom = Math.max(bottom, 999);
      return;
    }
    const d = depth[n.id] || 0;
    if (!layers.has(d)) layers.set(d, []);
    layers.get(d)!.push(n.id);
  });
  const maxDepth = Math.max(0, ...[...layers.keys()]);
  const draft = nodes.filter((n) => !reachable.has(n.id)).map((n) => n.id);
  const positions: Record<string, { x: number; y: number }> = {};
  const xStep = 360;
  const yStep = 280;
  const sortedDepths = [...layers.keys()].sort((a, b) => a - b);
  for (const d of sortedDepths) {
    const ids = layers.get(d)!;
    ids.sort((a, b) => (byId.get(a)?.y || 0) - (byId.get(b)?.y || 0));
    const total = ids.length;
    ids.forEach((id, index) => {
      positions[id] = {
        x: 80 + d * xStep,
        y: 120 + (index - (total - 1) / 2) * yStep + 5 * yStep,
      };
    });
  }
  const draftStartY = 120 + 5 * yStep + Math.max(0, ...sortedDepths) * 0;
  draft.forEach((id, index) => {
    positions[id] = { x: 80 + (index % 4) * xStep, y: draftStartY + 7 * yStep + Math.floor(index / 4) * yStep };
  });
  // 归一化到正值
  const ys = Object.values(positions).map((p) => p.y);
  const minY = ys.length ? Math.min(...ys) : 0;
  Object.keys(positions).forEach((id) => {
    positions[id].y = positions[id].y - minY + 120;
  });
  return positions;
}
