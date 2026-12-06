import React, { useMemo, useState } from 'react';
import type { EndingTag, EndingUnlock, RuntimeVariables, StoryProject } from '../types';
import { ENDING_TAG_META, NODE_TYPE_META } from '../constants';
import { getOutgoing } from '../lib/graph';
import { Badge, Button, Icon } from './ui/ui';

export interface Checkpoint {
  nodeId: string;
  nodeTitle: string;
  action: string;
  variables: RuntimeVariables;
  inspected: Record<string, string[]>;
  at: number;
}

export default function StorylineDrawer({
  project,
  currentId,
  visited,
  endings,
  checkpoints,
  debug,
  onRewind,
  onClose,
}: {
  project: StoryProject;
  currentId: string;
  visited: string[];
  endings: EndingUnlock[];
  checkpoints: Checkpoint[];
  debug: boolean;
  onRewind: (checkpoint: Checkpoint) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'tree' | 'endings'>('tree');
  const [godView, setGodView] = useState(debug);

  const positions = useMemo(() => {
    const byId = new Map(project.nodes.map((n) => [n.id, n]));
    const depth: Record<string, number> = {};
    project.nodes.forEach((n) => (depth[n.id] = 0));
    const queue = [project.entryNodeId];
    const seen = new Set<string>();
    while (queue.length) {
      const id = queue.shift()!;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const currentNode = byId.get(id);
      if (!currentNode) continue;
      for (const edge of getOutgoing(currentNode)) {
        if (!byId.has(edge.targetNodeId)) continue;
        depth[edge.targetNodeId] = Math.max(depth[edge.targetNodeId] || 0, (depth[id] || 0) + 1);
        queue.push(edge.targetNodeId);
      }
    }
    const layers = new Map<number, string[]>();
    project.nodes.forEach((n) => {
      const d = depth[n.id] || 0;
      if (!layers.has(d)) layers.set(d, []);
      layers.get(d)!.push(n.id);
    });
    const pos: Record<string, { x: number; y: number }> = {};
    for (const [d, ids] of layers) {
      ids.forEach((id, i) => {
        pos[id] = { x: 80 + d * 168, y: 80 + i * 92 };
      });
    }
    return pos;
  }, [project]);

  const width = Math.max(900, ...Object.values(positions).map((p) => p.x + 120));
  const height = Math.max(520, ...Object.values(positions).map((p) => p.y + 80));
  const visitedSet = new Set(visited);
  const endingsUnlocked = new Set(endings.map((e) => e.nodeId));
  const endingNodes = project.nodes.filter((n) => n.type === 'ending');
  const explorePercent = project.nodes.length ? Math.round((visited.length / project.nodes.length) * 100) : 0;

  return (
    <div className="worldtree-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="worldtree">
        <header className="worldtree-head">
          <div>
            <div className="worldtree-title"><Icon name="layers" size={16} /> 命运世界树</div>
            <div className="muted small">
              探索度 {explorePercent}%（{visited.length}/{project.nodes.length} 场） · 结局图鉴 {endingsUnlocked.size}/{endingNodes.length}
            </div>
          </div>
          <div className="row">
            <div className="segmented">
              <button type="button" className={`segmented-item${tab === 'tree' ? ' is-active' : ''}`} onClick={() => setTab('tree')}>❖ 世界树星图</button>
              <button type="button" className={`segmented-item${tab === 'endings' ? ' is-active' : ''}`} onClick={() => setTab('endings')}>结局图鉴 · 履历</button>
            </div>
            {debug && (
              <Button size="sm" variant={godView ? 'primary' : 'ghost'} icon="eye" onClick={() => setGodView((v) => !v)}>
                {godView ? '上帝全览已开' : '导演全览'}
              </Button>
            )}
            <button type="button" className="icon-btn" onClick={onClose}><Icon name="close" size={15} /></button>
          </div>
        </header>

        {tab === 'tree' ? (
          <div className="worldtree-body">
            <div className="worldtree-canvas">
              <svg width={width} height={height} className="worldtree-svg">
                {project.nodes.flatMap((node) =>
                  getOutgoing(node).map((edge) => {
                    const a = positions[node.id];
                    const b = positions[edge.targetNodeId];
                    if (!a || !b) return null;
                    const revealed = visitedSet.has(node.id) && (visitedSet.has(edge.targetNodeId) || godView);
                    const isCurrent = node.id === currentId;
                    return (
                      <line
                        key={`${node.id}-${edge.id}`}
                        x1={a.x + 96}
                        y1={a.y + 22}
                        x2={b.x}
                        y2={b.y + 22}
                        stroke={revealed ? (isCurrent ? '#e8b05c' : 'rgba(232,176,92,0.35)') : 'rgba(255,255,255,0.1)'}
                        strokeWidth={revealed ? 1.6 : 1}
                        strokeDasharray={revealed ? undefined : '4 5'}
                      />
                    );
                  }),
                )}
                {project.nodes.map((node) => {
                  const pos = positions[node.id];
                  if (!pos) return null;
                  const known = visitedSet.has(node.id) || godView;
                  const isCurrent = node.id === currentId;
                  const meta = NODE_TYPE_META[node.type];
                  const unlockedEnding = endingsUnlocked.has(node.id);
                  return (
                    <g
                      key={node.id}
                      transform={`translate(${pos.x},${pos.y})`}
                      className={`worldtree-node${isCurrent ? ' is-current' : ''}${known ? ' is-known' : ' is-fog'}${unlockedEnding ? ' is-ending-unlocked' : ''}`}
                      onClick={() => {
                        const cp = checkpoints.find((c) => c.nodeId === node.id);
                        if (cp) onRewind(cp);
                      }}
                      style={{ cursor: known ? 'pointer' : 'default' }}
                    >
                      <rect width={96} height={44} rx={8} fill={known ? `${meta.color}1f` : 'rgba(255,255,255,0.045)'} stroke={isCurrent ? '#e8b05c' : known ? `${meta.color}88` : 'rgba(255,255,255,0.1)'} strokeWidth={isCurrent ? 1.6 : 1} />
                      <text x={48} y={19} textAnchor="middle" fontSize={10} fill={known ? '#e9eef7' : '#5f6b80'}>
                        {known ? (node.title.length > 9 ? `${node.title.slice(0, 9)}…` : node.title) : '？？？'}
                      </text>
                      <text x={48} y={33} textAnchor="middle" fontSize={8.5} fill={known ? meta.color : '#4d586c'}>
                        {known ? meta.label : node.type === 'ending' ? '🔒 未解锁结局' : '迷雾节点'}
                      </text>
                      {isCurrent && <circle cx={90} cy={8} r={3.5} fill="#e8b05c" />}
                      {known && visitedSet.has(node.id) && node.id !== currentId && (
                        <text x={48} y={55} textAnchor="middle" fontSize={8} fill="#e8b05c" opacity={0.8}>↺ 回溯</text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
            <aside className="worldtree-side">
              <div className="section-label">结局图鉴</div>
              {endingNodes.map((node) => {
                const unlocked = endingsUnlocked.has(node.id);
                const tag = (node.endingTag || 'normal') as EndingTag;
                return (
                  <div key={node.id} className={`ending-mini${unlocked ? ' is-unlocked' : ''}`} style={{ '--tag-color': ENDING_TAG_META[tag].color } as React.CSSProperties}>
                    <span className="ending-mini-tag">{tag.toUpperCase()}</span>
                    <span className="ending-mini-title">{unlocked ? node.title : '🔒 未解锁结局'}</span>
                    {unlocked && <span className="ending-mini-summary">{node.summary}</span>}
                  </div>
                );
              })}
              <div className="worldtree-tip">
                <Icon name="info" size={12} />
                点击星图上已踏足节点的「↺ 回溯」，会连同当时的变量快照与搜证状态一并精准回滚。
              </div>
            </aside>
          </div>
        ) : (
          <div className="worldtree-body endings-body">
            <div className="endings-collection">
              <div className="section-label">多结局收集图鉴</div>
              <div className="ending-gallery">
                {endingNodes.map((node) => {
                  const unlocked = endingsUnlocked.has(node.id);
                  const tag = (node.endingTag || 'normal') as EndingTag;
                  return (
                    <div key={node.id} className={`ending-gallery-card${unlocked ? ' is-unlocked' : ''}`} style={{ '--tag-color': ENDING_TAG_META[tag].color } as React.CSSProperties}>
                      <span className="ending-gallery-tag">{ENDING_TAG_META[tag].label}</span>
                      <div className="ending-gallery-title">{unlocked ? node.title : '🔒 未解锁'}</div>
                      <div className="ending-gallery-summary">{unlocked ? node.summary : '继续探索其他分支，抵达这个结局。'}</div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="history-col">
              <div className="section-label">本局抉择时间轴</div>
              <div className="history-list">
                {[...checkpoints].reverse().map((cp, idx) => (
                  <div key={`${cp.nodeId}-${cp.at}-${idx}`} className="history-item">
                    <span className="history-dot" />
                    <div className="history-main">
                      <div className="history-title">{cp.nodeTitle}</div>
                      <div className="history-action">{cp.action}</div>
                    </div>
                    <Button size="sm" variant="ghost" icon="undo" onClick={() => onRewind(cp)}>
                      回溯重玩
                    </Button>
                  </div>
                ))}
                {checkpoints.length === 0 && <div className="muted small">还没有抉择记录。</div>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
