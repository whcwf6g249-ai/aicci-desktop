import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LintReport, StoryNode, StoryProject } from '../types';
import { NODE_TYPE_META } from '../constants';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { getOutgoing } from '../lib/graph';
import { makeNode } from '../lib/projectFactory';
import { uid } from '../lib/ids';
import { buildExpandedBranches, buildFoldback } from '../lib/topologyAI';
import { nodeIssues } from '../lib/linter';
import { Badge, Button, EmptyState, Icon, IconButton, MediaImg } from './ui/ui';

const NODE_W = 264;
const NODE_H = 258;
const PORT_Y = 70;

interface EdgeView {
  id: string;
  from: string;
  to: string;
  label: string;
  kind: string;
  condition?: string;
}

export default function TopologyCanvas({
  selectedId,
  onSelect,
  onOpenDirector,
  onPreview,
  lint,
}: {
  selectedId?: string;
  onSelect: (id?: string) => void;
  onOpenDirector: (id: string) => void;
  onPreview: (id: string) => void;
  lint: LintReport;
}) {
  const { project, mutate, addNode, connectNodes, duplicateNode, removeNode, disconnectEdge, updateEdge, setEntryNode, runAutoLayout, addChapter, renameChapter, removeChapter, toast } = useStudio();
  const { jobs } = useRenderQueue();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(0.86);
  const [pan, setPan] = useState({ x: 40, y: 80 });
  const [multi, setMulti] = useState<string[]>([]);
  const [chapterFilter, setChapterFilter] = useState<string>('all');
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [link, setLink] = useState<{ sourceId: string; x: number; y: number; startX: number; startY: number } | null>(null);
  const [createMenu, setCreateMenu] = useState<{ screenX: number; screenY: number; worldX: number; worldY: number; sourceId: string } | null>(null);
  const [viewportSize, setViewportSize] = useState({ w: 1200, h: 800 });
  const panStart = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; nodeX: number; nodeY: number } | null>(null);
  const didFitRef = useRef(false);

  // 首次载入自动居中适配全剧拓扑
  useEffect(() => {
    if (didFitRef.current || !project || viewportSize.w < 200 || !project.nodes.length) return;
    didFitRef.current = true;
    const xs = project.nodes.map((n) => n.x);
    const ys = project.nodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const bw = Math.max(1, Math.max(...xs) + NODE_W - minX);
    const bh = Math.max(1, Math.max(...ys) + NODE_H - minY);
    const z = Math.max(0.22, Math.min(1.1, Math.min((viewportSize.w - 120) / bw, (viewportSize.h - 150) / bh)));
    setZoom(z);
    setPan({
      x: (viewportSize.w - bw * z) / 2 - minX * z,
      y: (viewportSize.h - bh * z) / 2 - minY * z + 20,
    });
  }, [project, viewportSize]);

  const visibleNodes = useMemo(
    () => (chapterFilter === 'all' ? project?.nodes || [] : (project?.nodes || []).filter((n) => n.chapterId === chapterFilter)),
    [project?.nodes, chapterFilter],
  );
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const edges = useMemo<EdgeView[]>(() => {
    const list: EdgeView[] = [];
    for (const node of visibleNodes) {
      for (const edge of getOutgoing(node)) {
        if (!edge.targetNodeId || !visibleIds.has(edge.targetNodeId)) continue;
        list.push({
          id: edge.id,
          from: node.id,
          to: edge.targetNodeId,
          label: edge.label,
          kind: edge.kind,
          condition: edge.condition,
        });
      }
    }
    return list;
  }, [visibleNodes, visibleIds]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (e.ctrlKey || e.metaKey || !e.shiftKey) {
        const worldX = (px - pan.x) / zoom;
        const worldY = (py - pan.y) / zoom;
        const nextZoom = Math.max(0.22, Math.min(1.65, zoom * (e.deltaY > 0 ? 0.9 : 1.1)));
        setZoom(nextZoom);
        setPan({ x: px - worldX * nextZoom, y: py - worldY * nextZoom });
      } else {
        setPan((prev) => ({ x: prev.x - e.deltaX, y: prev.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, pan]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (dragRef.current) {
        const drag = dragRef.current;
        const dx = (e.clientX - drag.startX) / zoom;
        const dy = (e.clientY - drag.startY) / zoom;
        mutate((draft) => {
          const node = draft.nodes.find((n) => n.id === drag.id);
          if (node) {
            node.x = drag.nodeX + dx;
            node.y = drag.nodeY + dy;
          }
        }, { coalesceKey: `drag:${drag.id}` });
      } else if (panStart.current) {
        const start = panStart.current;
        setPan({ x: start.panX + (e.clientX - start.x), y: start.panY + (e.clientY - start.y) });
      } else if (link) {
        const rect = viewportRef.current?.getBoundingClientRect();
        if (rect) setLink({ ...link, x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom });
      }
    };
    const onUp = (e: PointerEvent) => {
      dragRef.current = null;
      panStart.current = null;
      if (link) {
        const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-node-id]') as HTMLElement | null;
        const targetId = target?.dataset.nodeId;
        if (targetId && targetId !== link.sourceId) {
          connectNodes(link.sourceId, targetId);
        } else {
          const rect = viewportRef.current?.getBoundingClientRect();
          if (rect) {
            const worldX = (e.clientX - rect.left - pan.x) / zoom;
            const worldY = (e.clientY - rect.top - pan.y) / zoom;
            const dist = Math.hypot(e.clientX - (link.startX * zoom + pan.x + rect.left), e.clientY - (link.startY * zoom + pan.y + rect.top));
            if (dist > 34) {
              setCreateMenu({ screenX: e.clientX - rect.left, screenY: e.clientY - rect.top, worldX, worldY, sourceId: link.sourceId });
            }
          }
        }
        setLink(null);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [zoom, pan, link, mutate, connectNodes]);

  useEffect(() => {
    if (!selectedId) setMulti([]);
  }, [selectedId]);

  if (!project) return null;

  const getNode = (id: string) => project.nodes.find((n) => n.id === id);

  const fit = () => {
    if (!visibleNodes.length) return;
    const xs = visibleNodes.map((n) => n.x);
    const ys = visibleNodes.map((n) => n.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs) + NODE_W;
    const maxY = Math.max(...ys) + NODE_H;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const z = Math.max(0.22, Math.min(1.2, Math.min((viewportSize.w - 160) / bw, (viewportSize.h - 160) / bh)));
    setZoom(z);
    setPan({
      x: (viewportSize.w - bw * z) / 2 - minX * z,
      y: (viewportSize.h - bh * z) / 2 - minY * z,
    });
  };

  const selectNode = (node: StoryNode, additive: boolean) => {
    onSelect(node.id);
    setMulti((prev) => {
      if (additive) {
        if (prev.includes(node.id)) return prev.filter((id) => id !== node.id);
        return [...prev, node.id];
      }
      return [node.id];
    });
    setSelectedEdge(null);
  };

  const startDrag = (e: React.PointerEvent, node: StoryNode) => {
    const target = e.target as HTMLElement;
    if (target.closest('input,textarea,select,button,.port,.node-play')) return;
    e.stopPropagation();
    dragRef.current = { id: node.id, startX: e.clientX, startY: e.clientY, nodeX: node.x, nodeY: node.y };
  };

  const createNodeAt = (type: StoryNode['type'], x: number, y: number, sourceId?: string) => {
    const anchor = sourceId ? getNode(sourceId) : selectedId ? getNode(selectedId) : undefined;
    const node = makeNode({
      title: `新${NODE_TYPE_META[type].label}场次`,
      type,
      chapterId: anchor?.chapterId || project.chapters[0]?.id || '',
      x,
      y,
      sceneId: anchor?.sceneId,
      characterIds: anchor?.characterIds || [],
      imagePrompt: anchor ? `${anchor.imagePrompt}，同一空间的新冲突瞬间` : '电影感定帧，人物与空间关系清晰',
      videoPrompt: anchor ? '00.00 承接前场；00.05 人物动作推进；00.10 情绪落点' : '',
      timeoutSeconds: 15,
      ...(type === 'ending' ? { endingTag: 'normal' as const, summary: '在这里写下这个结局的复盘寄语。' } : {}),
      ...(type === 'ai_dialogue'
        ? {
            npcCharacterId: project.characters[0]?.id,
            openingLine: '你只有三句话的时间。',
            goalDescription: '在限定轮数内说服对方，或逼出关键信息。',
            maxTurns: 3,
            outcomes: [],
          }
        : {}),
    });
    addNode(node);
    onSelect(node.id);
    if (sourceId) connectNodes(sourceId, node.id);
    setCreateMenu(null);
  };

  const addFromDock = (type: StoryNode['type']) => {
    const anchor = selectedId ? getNode(selectedId) : undefined;
    const x = anchor ? anchor.x + 360 : 80;
    const y = anchor ? anchor.y : 120;
    createNodeAt(type, x, y);
  };

  const aiExpand = () => {
    if (!selectedId) {
      toast('请先选中一个场次节点', 'warning');
      return;
    }
    const { nodes, choices } = buildExpandedBranches(project, selectedId);
    if (!nodes.length) return;
    mutate((draft) => {
      const anchor = draft.nodes.find((n) => n.id === selectedId);
      if (!anchor) return;
      if (anchor.type === 'ending') {
        anchor.type = 'video_scene';
        anchor.endingTag = undefined;
        anchor.summary = undefined;
      }
      anchor.choices = [...anchor.choices, ...choices];
      if (!anchor.choices.some((c) => c.isDefaultOnTimeout) && anchor.choices[0]) anchor.choices[0].isDefaultOnTimeout = true;
      if (anchor.type === 'video_scene' && anchor.timeoutSeconds === 0) anchor.timeoutSeconds = 15;
      draft.nodes.push(...nodes);
    });
    toast('AI 已续写 2 条冲突支线', 'success');
  };

  const foldback = () => {
    if (multi.length < 2) return;
    const { spine, branchPatches } = buildFoldback(project, multi);
    if (!spine) return;
    mutate((draft) => {
      for (const patch of branchPatches) {
        const node = draft.nodes.find((n) => n.id === patch.nodeId);
        if (node) Object.assign(node, patch.patch);
      }
      draft.nodes.push(spine);
    });
    onSelect(spine.id);
    toast(`已将 ${multi.length} 条支线珍珠链收束，并写入差异化状态烙印`, 'success');
  };

  const selectedEdgeView = selectedEdge ? edges.find((e) => e.id === selectedEdge) : undefined;
  const selectedEdgePos = (() => {
    if (!selectedEdgeView) return null;
    const a = getNode(selectedEdgeView.from);
    const b = getNode(selectedEdgeView.to);
    if (!a || !b) return null;
    const sx = a.x + NODE_W;
    const ex = b.x;
    return {
      x: ((sx + ex) / 2) * zoom + pan.x,
      y: ((a.y + PORT_Y + b.y + PORT_Y) / 2) * zoom + pan.y,
    };
  })();

  const primary = selectedId ? getNode(selectedId) : undefined;
  const multiCount = multi.length;

  return (
    <div className="topology-view">
      <div className="topology-toolbar">
        <div className="chapter-pills">
          <button type="button" className={`chapter-pill${chapterFilter === 'all' ? ' is-active' : ''}`} onClick={() => setChapterFilter('all')}>
            全部 ({project.nodes.length})
          </button>
          {project.chapters.map((chapter) => {
            const count = project.nodes.filter((n) => n.chapterId === chapter.id).length;
            const active = chapterFilter === chapter.id;
            return (
              <span key={chapter.id} className={`chapter-pill-wrap${active ? ' is-active' : ''}`}>
                <button type="button" className={`chapter-pill${active ? ' is-active' : ''}`} onClick={() => setChapterFilter(chapter.id)}>
                  {active ? (
                    <input
                      className="chapter-rename-input"
                      value={chapter.title}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => renameChapter(chapter.id, e.target.value)}
                    />
                  ) : (
                    chapter.title
                  )}{' '}
                  ({count})
                </button>
                {active && project.chapters.length > 1 && (
                  <button type="button" className="chapter-remove" title="移除该幕（场次自动归并入首幕）" onClick={() => removeChapter(chapter.id)}>
                    <Icon name="close" size={10} />
                  </button>
                )}
              </span>
            );
          })}
          <button type="button" className="chapter-pill chapter-add" onClick={addChapter}>
            + 新幕
          </button>
        </div>
        <div className="spacer" />
        <div className="zoom-control">
          <IconButton icon="zoomOut" label="缩小" onClick={() => setZoom((z) => Math.max(0.22, z * 0.9))} />
          <span className="mono">{Math.round(zoom * 100)}%</span>
          <IconButton icon="zoomIn" label="放大" onClick={() => setZoom((z) => Math.min(1.65, z * 1.1))} />
          <Button size="sm" variant="ghost" icon="layout" onClick={fit}>
            居中
          </Button>
        </div>
      </div>

      <div
        className="flow-viewport"
        ref={viewportRef}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('.node-card,.flow-dock,.edge-popover,.create-menu,.flow-minimap')) return;
          panStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
          onSelect(undefined);
          setSelectedEdge(null);
        }}
      >
        <div className="flow-world" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <svg className="flow-edges" width={4000} height={3000} style={{ overflow: 'visible' }}>
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#4a5670" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const a = getNode(edge.from);
              const b = getNode(edge.to);
              if (!a || !b) return null;
              const sx = a.x + NODE_W;
              const sy = a.y + PORT_Y;
              const ex = b.x;
              const ey = b.y + PORT_Y;
              const dx = Math.max(50, Math.abs(ex - sx) * 0.45);
              const path = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${ex - dx} ${ey}, ${ex} ${ey}`;
              const isAI = edge.kind === 'ai-outcome';
              const isFallback = edge.kind === 'ai-fallback';
              const isInv = edge.kind === 'investigation-next';
              const hasCondition = Boolean(edge.condition);
              const cls = `flow-edge${isAI ? ' is-ai' : ''}${isFallback ? ' is-fallback' : ''}${isInv ? ' is-inv' : ''}${hasCondition ? ' is-conditional' : ''}${selectedEdge === edge.id ? ' is-selected' : ''}`;
              return (
                <g key={edge.id}>
                  <path d={path} className={cls} markerEnd="url(#arrow)" onClick={(e) => { e.stopPropagation(); setSelectedEdge(edge.id); }} />
                  {(hasCondition || isAI || isInv) && (
                    <text x={(sx + ex) / 2} y={(sy + ey) / 2 - 6} className="edge-label">
                      {isFallback ? '轮尽保底' : isInv ? '搜证解锁' : hasCondition ? `条件 · ${edge.label.slice(0, 12)}` : edge.label.slice(0, 14)}
                    </text>
                  )}
                </g>
              );
            })}
            {link && (() => {
              const a = getNode(link.sourceId);
              if (!a) return null;
              const sx = a.x + NODE_W;
              const sy = a.y + PORT_Y;
              return <path d={`M ${sx} ${sy} L ${link.x} ${link.y}`} className="flow-edge is-temp" />;
            })()}
          </svg>

          {visibleNodes.map((node) => {
            const meta = NODE_TYPE_META[node.type];
            const issues = nodeIssues(lint, node.id);
            const hasError = issues.some((i) => i.level === 'error');
            const hasWarning = !hasError && issues.length > 0;
            const activeJob = jobs.find((j) => j.nodeId === node.id && ['submitting', 'polling', 'downloading'].includes(j.status));
            const selected = selectedId === node.id;
            const inMulti = multi.includes(node.id);
            const chapter = project.chapters.find((c) => c.id === node.chapterId);
            const firstLine = node.dialogue[0];
            return (
              <div
                key={node.id}
                data-node-id={node.id}
                className={`node-card${selected ? ' is-selected' : ''}${inMulti ? ' is-multi' : ''}${chapterFilter !== 'all' && node.chapterId !== chapterFilter ? ' is-dim' : ''}`}
                style={{ left: node.x, top: node.y, width: NODE_W }}
                onPointerDown={(e) => startDrag(e, node)}
                onClick={(e) => selectNode(node, e.shiftKey)}
                onDoubleClick={(e) => { e.stopPropagation(); onOpenDirector(node.id); }}
              >
                <div className="node-thumb">
                  <MediaImg src={node.keyframeUrl} alt={node.title} />
                  <div className="node-badges">
                    <span className="node-type-badge" style={{ background: `${meta.color}22`, color: meta.color, borderColor: `${meta.color}55` }}>
                      {meta.label}
                    </span>
                    {project.entryNodeId === node.id && <Badge tone="amber">起点</Badge>}
                    {selected && <Badge tone="neutral">在拍</Badge>}
                  </div>
                  <div className="node-thumb-actions">
                    <button type="button" className="node-play" title="从此场开始试玩" onClick={(e) => { e.stopPropagation(); onPreview(node.id); }}>
                      <Icon name="play" size={13} />
                    </button>
                  </div>
                  {node.type === 'ending' && node.endingTag && (
                    <span className="node-ending-tag">{node.endingTag.toUpperCase()} END</span>
                  )}
                  {activeJob && (
                    <div className="node-progress">
                      <span style={{ width: `${Math.round(activeJob.progress)}%` }} />
                      <em>{activeJob.type.replace('node_', '')} {Math.round(activeJob.progress)}%</em>
                    </div>
                  )}
                </div>
                <div className="node-body">
                  <div className="node-title-row">
                    <input
                      className="node-title-input"
                      value={node.title}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setNodeTitle(node.id, e.target.value)}
                    />
                    {(hasError || hasWarning) && (
                      <span className={`node-warn${hasError ? ' is-error' : ''}`} title={issues.map((i) => i.message).join('\n')}>
                        <Icon name="alert" size={12} />
                      </span>
                    )}
                  </div>
                  <input
                    className="node-line-input"
                    value={firstLine?.text || ''}
                    placeholder="本场起幅对白…"
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => updateFirstLine(node, e.target.value)}
                  />
                  <div className="node-foot">
                    <span className="node-model ellipsis">{node.producedModel || chapter?.title || '未分幕'}</span>
                    <div className="node-media-dots">
                      <span className={`media-dot${node.videoUrl ? ' is-video' : node.keyframeUrl ? ' is-keyframe' : ''}`} title={node.videoUrl ? '视频成片已就绪' : node.keyframeUrl ? '首帧已就绪' : '纯文本草稿'} />
                      <span className="node-stat"><Icon name="clock" size={11} />{node.durationSec}s</span>
                      <span className="node-stat"><Icon name="film" size={11} />{node.takes.length}</span>
                      {node.dialogue.some((l) => l.ttsReady) && <Icon name="volume" size={11} color="var(--primitive-blue-500)" />}
                      {node.videoUrl && <Icon name="video" size={11} color="var(--primitive-emerald-500)" />}
                    </div>
                  </div>
                </div>
                <span className="port port-in" />
                <span
                  className="port port-out"
                  title="拖拽建立分支连线"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const rect = viewportRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    setLink({
                      sourceId: node.id,
                      startX: node.x + NODE_W,
                      startY: node.y + PORT_Y,
                      x: (e.clientX - rect.left - pan.x) / zoom,
                      y: (e.clientY - rect.top - pan.y) / zoom,
                    });
                  }}
                />
              </div>
            );
          })}
        </div>

        {selectedEdgeView && selectedEdgePos && (
          <div className="edge-popover" style={{ left: Math.max(12, Math.min(viewportSize.w - 300, selectedEdgePos.x - 150)), top: Math.max(12, Math.min(viewportSize.h - 240, selectedEdgePos.y + 14)) }}>
            <div className="edge-popover-head">
              <Icon name="link" size={13} />
              <span>{selectedEdgeView.kind === 'ai-outcome' ? 'AI 审讯判定走向编辑' : selectedEdgeView.kind === 'ai-fallback' ? 'AI 轮尽保底连线' : selectedEdgeView.kind === 'investigation-next' ? '搜证解锁连线' : '分支连线原位编辑'}</span>
              <button type="button" onClick={() => setSelectedEdge(null)}><Icon name="close" size={12} /></button>
            </div>
            <label className="field">
              <span className="field-label">选项文案</span>
              <input className="input input-sm" value={selectedEdgeView.label} onChange={(e) => updateEdge(selectedEdgeView.id, { label: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">跳转目标</span>
              <select className="select select-sm" value={selectedEdgeView.to} onChange={(e) => updateEdge(selectedEdgeView.id, { targetNodeId: e.target.value })}>
                {project.nodes.filter((n) => n.id !== selectedEdgeView.from).map((n) => (
                  <option key={n.id} value={n.id}>[{NODE_TYPE_META[n.type].short}] {n.title}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">解锁条件</span>
              <input className="input input-sm mono" value={selectedEdgeView.condition || ''} placeholder="留空默认开放" onChange={(e) => updateEdge(selectedEdgeView.id, { condition: e.target.value })} />
            </label>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <label className="check-line">
                <input type="checkbox" onChange={(e) => updateEdge(selectedEdgeView.id, { isDefault: e.target.checked })} />
                倒计时默认项
              </label>
              <Button size="sm" variant="danger" icon="scissors" onClick={() => { disconnectEdge(selectedEdgeView.id); setSelectedEdge(null); }}>
                断开连线
              </Button>
            </div>
          </div>
        )}

        {createMenu && (
          <div className="create-menu" style={{ left: createMenu.screenX, top: createMenu.screenY }}>
            <div className="create-menu-head">连线新建</div>
            {(Object.keys(NODE_TYPE_META) as Array<keyof typeof NODE_TYPE_META>).map((type) => (
              <button key={type} type="button" onClick={() => createNodeAt(type, createMenu.worldX, createMenu.worldY, createMenu.sourceId)}>
                <span className="node-type-dot" style={{ background: NODE_TYPE_META[type].color }} />
                {NODE_TYPE_META[type].label}
              </button>
            ))}
          </div>
        )}

        {visibleNodes.length === 0 && (
          <div className="topology-empty">
            <EmptyState
              icon="branch"
              title="这一幕还没有场次"
              description="使用底部工具岛新建剧情、搜证、AI 交锋或结局节点，或切回「全部」查看其他分幕。"
              action={<Button variant="primary" icon="plus" onClick={() => addFromDock('video_scene')}>新建第一场</Button>}
            />
          </div>
        )}

        <div className="flow-minimap">
          <div className="minimap-title">鹰眼缩略图</div>
          <svg width={180} height={104} viewBox="0 0 180 104">
            {(() => {
              if (!project.nodes.length) return null;
              const xs = project.nodes.map((n) => n.x);
              const ys = project.nodes.map((n) => n.y);
              const minX = Math.min(...xs);
              const minY = Math.min(...ys);
              const maxX = Math.max(...xs) + NODE_W;
              const maxY = Math.max(...ys) + NODE_H;
              const bw = maxX - minX;
              const bh = maxY - minY;
              const scale = Math.min(168 / bw, 88 / bh);
              const ox = 6 - minX * scale;
              const oy = 8 - minY * scale;
              return (
                <>
                  {project.nodes.map((n) => (
                    <rect
                      key={n.id}
                      x={n.x * scale + ox}
                      y={n.y * scale + oy}
                      width={Math.max(3, NODE_W * scale)}
                      height={Math.max(2, NODE_H * scale)}
                      rx={1.5}
                      fill={NODE_TYPE_META[n.type].color}
                      opacity={n.id === selectedId ? 0.95 : 0.45}
                    />
                  ))}
                  <rect
                    x={(-pan.x / zoom) * scale + ox}
                    y={(-pan.y / zoom) * scale + oy}
                    width={(viewportSize.w / zoom) * scale}
                    height={(viewportSize.h / zoom) * scale}
                    fill="none"
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth={0.8}
                    rx={2}
                  />
                </>
              );
            })()}
          </svg>
        </div>

        <div className="flow-dock">
          <div className="dock-group">
            <Button size="sm" variant="ghost" icon="plus" onClick={() => addFromDock('video_scene')}>剧情</Button>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => addFromDock('investigation')}>搜证</Button>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => addFromDock('ai_dialogue')}>AI 交锋</Button>
            <Button size="sm" variant="ghost" icon="plus" onClick={() => addFromDock('ending')}>结局</Button>
          </div>
          <span className="dock-sep" />
          <Button size="sm" variant="ghost" icon="layout" onClick={runAutoLayout}>自动排版</Button>
          <Button size="sm" variant="ghost" icon="copy" onClick={() => selectedId && duplicateNode(selectedId)} disabled={!selectedId}>复制</Button>
          <Button size="sm" variant="ghost" icon="trash" onClick={() => { if (selectedEdge) { disconnectEdge(selectedEdge); setSelectedEdge(null); } else if (selectedId) removeNode(selectedId); }} disabled={!selectedId && !selectedEdge}>断开 (Del)</Button>
          <Button size="sm" variant="secondary" icon="spark" onClick={aiExpand} disabled={!selectedId}>AI 续写分支</Button>
          {multiCount >= 2 ? (
            <Button size="sm" variant="primary" icon="layers" onClick={foldback}>珍珠链收束 ({multiCount} 支线)</Button>
          ) : (
            <Button size="sm" variant="ghost" icon="layers" disabled>珍珠链收束</Button>
          )}
          <Button size="sm" variant="outline" icon="film" onClick={() => selectedId && onOpenDirector(selectedId)} disabled={!selectedId}>进入分镜制作</Button>
        </div>
      </div>
    </div>
  );

  function setNodeTitle(nodeId: string, title: string) {
    mutate((draft) => {
      const node = draft.nodes.find((n) => n.id === nodeId);
      if (node) node.title = title;
    }, { coalesceKey: `node:${nodeId}:title` });
  }

  function updateFirstLine(node: StoryNode, text: string) {
    mutate((draft) => {
      const target = draft.nodes.find((n) => n.id === node.id);
      if (!target) return;
      if (target.dialogue.length === 0) {
        target.dialogue.push({
          id: uid('line'),
          speakerId: target.characterIds[0] || 'narrator',
          text,
          emotionWeights: { calm: 0.7, happy: 0, angry: 0, sad: 0, afraid: 0, surprised: 0, melancholic: 0, disgusted: 0 },
          emotionPreset: 'calm',
        });
      } else {
        target.dialogue[0].text = text;
      }
    }, { coalesceKey: `node:${node.id}:line0` });
  }
}
