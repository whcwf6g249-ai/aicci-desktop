import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelSlots, StoryProject } from '../types';
import { useStudio } from '../state/studioContext';
import { RenderQueueProvider } from '../state/renderQueueContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { lintStoryProject } from '../lib/linter';
import { exportProjectJson, listProjectSummaries } from '../lib/storage';
import { downloadBlob } from '../lib/media';
import { NODE_TYPE_META } from '../constants';
import { navigate } from '../app';
import { Badge, Button, Icon, IconButton, MediaImg } from './ui/ui';
import AssetVault from './assetVault';
import TopologyCanvas from './topologyCanvas';
import DirectorStage from './directorStage';
import ScriptView from './scriptView';
import LiveTheatre from './liveTheatre';
import NodeInspector from './nodeInspector';
import ModelMarketplace from './modelMarketplace';
import AiPipelineModal from './aiPipelineModal';
import BalanceModal from './balanceModal';
import ExportModal from './exportModal';
import RenderQueuePopover from './renderQueuePopover';
import QualityCenterModal from './qualityCenterModal';
import { auditProject } from '../lib/quality';
import { getReleaseCoverage } from '../lib/releaseCoverage';
import { WalletModal } from './hubModals';

type View = 'topology' | 'director' | 'script' | 'theatre';
type ModalKey = 'pipeline' | 'market' | 'balance' | 'export' | 'wallet' | null;

const VIEWS: Array<{ id: View; label: string; icon: string }> = [
  { id: 'script', label: '台本', icon: 'book' },
  { id: 'topology', label: '拓扑', icon: 'branch' },
  { id: 'director', label: '导演台', icon: 'film' },
  { id: 'theatre', label: '实机剧场', icon: 'play' },
];

function Filmstrip({ selectedId, onSelect }: { selectedId?: string; onSelect: (id: string) => void }) {
  const { project } = useStudio();
  const { jobs } = useRenderQueue();
  const [filter, setFilter] = useState<'all' | 'missing' | 'ready'>('all');
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, filter]);
  if (!project) return null;
  const chapters = new Map(project.chapters.map((chapter, index) => [chapter.id, index]));
  const ordered = [...project.nodes].sort((a, b) =>
    (chapters.get(a.chapterId) ?? 0) - (chapters.get(b.chapterId) ?? 0) || a.x - b.x,
  );
  const shown = ordered.filter((node) => filter === 'all' || Boolean(node.videoUrl) === (filter === 'ready'));
  const index = shown.findIndex((node) => node.id === selectedId);
  const inFlight = new Set(jobs.filter((job) => job.type === 'node_video' &&
    ['queued', 'submitting', 'polling', 'downloading'].includes(job.status)).map((job) => job.nodeId));
  return (
    <div className="studio-scenes">
      <header className="studio-scenes-head">
        <strong>场次</strong>
        <div className="studio-scene-filters" aria-label="筛选场次">
          {(['all', 'missing', 'ready'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
              {{ all: '全部', missing: '待成片', ready: '已成片' }[value]}
            </button>
          ))}
        </div>
      </header>
      <div className="filmstrip">
        <button type="button" aria-label="上一场" className="filmstrip-arrow" onClick={() => onSelect(shown[index - 1].id)} disabled={index <= 0}>
          <Icon name="chevronLeft" size={15} />
        </button>
        <div className="filmstrip-track">
          {shown.map((node) => {
            const selected = node.id === selectedId;
            const state = inFlight.has(node.id) ? '生成中' : node.videoUrl ? '已成片' : node.keyframeUrl ? '有分镜' : '待成片';
            const image = node.keyframeUrl || project.scenes.find((scene) => scene.id === node.sceneId)?.referenceImageUrl;
            return (
              <button key={node.id} ref={selected ? activeRef : undefined} type="button"
                className={`filmstrip-pill${selected ? ' is-active' : ''}`}
                aria-pressed={selected} onClick={() => onSelect(node.id)} title={node.title}>
                <div className={`studio-scene-thumb is-${node.type}`}>
                  {image ? <MediaImg src={image} alt="" /> : <Icon name={NODE_TYPE_META[node.type].icon} size={15} />}
                </div>
                <div className="studio-scene-copy">
                  <span className="ellipsis">{node.title}</span>
                  <small><i className={inFlight.has(node.id) ? 'is-busy' : node.videoUrl ? 'is-ready' : ''} />{state}</small>
                </div>
              </button>
            );
          })}
          {!shown.length && <span className="studio-scenes-empty">当前筛选下没有场次</span>}
        </div>
        <button type="button" aria-label="下一场" className="filmstrip-arrow" onClick={() => onSelect(shown[index + 1].id)} disabled={index >= shown.length - 1}>
          <Icon name="chevronRight" size={15} />
        </button>
      </div>
    </div>
  );
}

function WorkbenchInner() {
  const { project, updateMeta, undo, redo, pastCount, futureCount, flushSave, removeNode, duplicateNode, mutate, toast, load } = useStudio();
  const { activeCount } = useRenderQueue();
  const [view, setView] = useState<View>('director');
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [theatreStart, setTheatreStart] = useState<string | undefined>(undefined);
  const [sidePanel, setSidePanel] = useState<'assets' | 'inspector' | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  const [modal, setModal] = useState<ModalKey>(null);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const coverage = useMemo(() => project ? getReleaseCoverage(project) : null, [project]);
  const lint = useMemo(() => (project ? lintStoryProject(project) : null), [project]);
  const quality = useMemo(() => (project && lint ? auditProject(project, lint) : null), [project, lint]);
  const summaries = useMemo(() => listProjectSummaries(), [project?.id, project?.updatedAt]);
  const selectedNode = project?.nodes.find((n) => n.id === selectedId) || project?.nodes.find((n) => n.id === project.entryNodeId) || project?.nodes[0];
  const deadlockCount = lint ? lint.errorCount + Math.max(0, lint.totalEndings - lint.reachableEndings) : 0;
  const healthy = Boolean(lint && deadlockCount === 0 && lint.totalEndings > 0);

  useEffect(() => {
    if (!project) return;
    if (!selectedId || !project.nodes.some((n) => n.id === selectedId)) {
      setSelectedId(project.entryNodeId || project.nodes[0]?.id);
    }
  }, [project?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!immersive) return;
    document.documentElement.dataset.idramaImmersive = 'true';
    rootRef.current?.classList.add('is-immersive');
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    return () => {
      delete document.documentElement.dataset.idramaImmersive;
      rootRef.current?.classList.remove('is-immersive');
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    };
  }, [immersive]);

  useEffect(() => {
    if (!toolsOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setToolsOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [toolsOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = Boolean(target.closest('input,textarea,select,[contenteditable="true"]'));
      if ((e as unknown as { isComposing?: boolean }).isComposing) return;
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === 'z') {
        if (inInput) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (meta && e.key.toLowerCase() === 'y') {
        if (inInput) return;
        e.preventDefault();
        redo();
        return;
      }
      if (meta && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidePanel((panel) => panel === 'assets' ? null : 'assets');
        return;
      }
      if (meta && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setSidePanel((panel) => panel === 'inspector' ? null : 'inspector');
        return;
      }
      if ((meta && e.shiftKey && e.key.toLowerCase() === 'f') || e.key === 'F11') {
        e.preventDefault();
        setImmersive((v) => !v);
        return;
      }
      if (meta && e.key.toLowerCase() === 'd') {
        if (inInput) return;
        if (view === 'topology' && selectedId) {
          e.preventDefault();
          duplicateNode(selectedId);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (modal || queueOpen || qualityOpen) return;
        if (toolsOpen) {
          setToolsOpen(false);
          toolsRef.current?.querySelector('button')?.focus();
          return;
        }
        if (sidePanel) {
          setSidePanel(null);
          if (view !== 'theatre') return;
        }
        if (view === 'theatre') {
          e.preventDefault();
          setView('director');
          return;
        }
        if (immersive) {
          e.preventDefault();
          setImmersive(false);
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && view === 'topology' && selectedId && !inInput && !modal) {
        e.preventDefault();
        removeNode(selectedId);
        setSelectedId(project?.entryNodeId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, selectedId, modal, queueOpen, qualityOpen, toolsOpen, sidePanel, immersive, undo, redo, duplicateNode, removeNode, project?.entryNodeId]);

  if (!project || !lint) return null;

  const openPreview = (nodeId: string) => {
    setTheatreStart(nodeId);
    setView('theatre');
  };

  const bindModel = (slot: keyof ModelSlots, modelId: string) => {
    mutate((draft) => {
      draft.defaults[slot] = modelId;
      if (slot === 'videoModel') delete draft.videoModelId;
    });
    toast('已更新全剧默认模型槽位', 'success');
  };

  const leave = () => {
    flushSave();
    navigate('/interactive-drama');
  };

  const switchProject = (id: string) => {
    if (id === project.id) return;
    flushSave();
    load(id);
    navigate(`/interactive-drama/${id}`);
    setSidePanel(null);
    setView('director');
  };

  const showInspector = Boolean((view === 'director' || view === 'topology') && selectedNode);
  const panelVisible = view !== 'theatre' && (sidePanel === 'assets' || (sidePanel === 'inspector' && showInspector));
  const healthLabel = healthy ? `${lint.reachableEndings}/${lint.totalEndings} 结局` : `${deadlockCount} 死锁`;

  const exportBackup = () => {
    const safe = project.title.replace(/[\\/:*?"<>|]/g, '_');
    downloadBlob(new Blob([exportProjectJson(project)], { type: 'application/json' }), `${safe}.project.json`);
    toast('已导出工程 JSON 备份', 'success');
  };

  return (
    <div className="workbench studio-workbench" ref={rootRef}>
      <header className="wb-topbar">
        <div className="wb-left">
          <Button className="wb-back" variant="ghost" size="sm" icon="chevronLeft" aria-label="项目库" onClick={leave}><span>项目库</span></Button>
          <input
            className="wb-title-input"
            value={project.title}
            onChange={(e) => updateMeta({ title: e.target.value }, 'project:title')}
            aria-label="剧名"
            title="编辑剧名"
          />
          {project.generationSource === 'llm' && (
            <span title={project.generationModel}><Badge tone="green">AI 原创</Badge></span>
          )}
          {project.generationSource === 'local' && <Badge tone="rose">本地模板</Badge>}
          <div className="wb-undo">
            <IconButton icon="undo" label={`撤销 (${pastCount})`} onClick={undo} disabled={pastCount === 0} />
            <IconButton icon="redo" label={`重做 (${futureCount})`} onClick={redo} disabled={futureCount === 0} />
          </div>
        </div>

        <div className="wb-right">
          <div className="wb-quick">
            <button type="button" className={`health-badge${healthy ? ' is-healthy' : ' is-danger'}`} onClick={() => setModal('balance')}>
              <span className={`dot ${healthy ? 'dot-green' : ''}`} style={healthy ? undefined : { background: 'var(--primitive-rose-500)' }} />
              {healthLabel}
            </button>
            {quality && <button type="button" className={`quality-capsule grade-${quality.grade}`} onClick={() => setQualityOpen(true)}>
              <Icon name="check" size={14} /> 质检 {quality.score}
            </button>}
            <Button size="sm" icon="spark" onClick={() => setModal('pipeline')}>AI 管线</Button>
            <Button size="sm" variant={activeCount > 0 ? 'secondary' : 'ghost'} icon="layers" onClick={() => setQueueOpen((v) => !v)}>
              {activeCount > 0 ? `${activeCount} 运行中` : '渲染队列'}
            </Button>
          </div>
          <Button className="wb-export" size="sm" variant="primary" icon="download" aria-label="导出与提审" onClick={() => setModal('export')}>
            导出<span>与提审</span>
          </Button>
          <div className="wb-tools" ref={toolsRef}>
            <Button size="sm" variant="outline" icon="menu" aria-expanded={toolsOpen} aria-controls="project-tools"
              onClick={() => setToolsOpen((value) => !value)}>
              工具{activeCount > 0 && <span className="wb-tools-busy">{activeCount}</span>}
            </Button>
            {toolsOpen && (
              <div id="project-tools" className="wb-tools-panel" aria-label="工程工具">
                <label className="field">
                  <span className="field-label">切换剧集</span>
                  <select className="select" value={project.id} onChange={(event) => { switchProject(event.target.value); setToolsOpen(false); }}>
                    {summaries.map((summary) => <option key={summary.id} value={summary.id}>{summary.title}</option>)}
                  </select>
                </label>
                <div className="wb-tools-compact">
                  <Button icon="undo" onClick={undo} disabled={pastCount === 0}>撤销</Button>
                  <Button icon="redo" onClick={redo} disabled={futureCount === 0}>重做</Button>
                  <Button icon="branch" onClick={() => { setModal('balance'); setToolsOpen(false); }}>{healthLabel}</Button>
                  {quality && <Button icon="check" onClick={() => { setQualityOpen(true); setToolsOpen(false); }}>质检 {quality.score}</Button>}
                  <Button icon="spark" onClick={() => { setModal('pipeline'); setToolsOpen(false); }}>AI 管线</Button>
                  <Button icon="layers" onClick={() => { setQueueOpen(true); setToolsOpen(false); }}>
                    {activeCount > 0 ? `渲染队列 · ${activeCount} 运行中` : '渲染队列'}
                  </Button>
                </div>
                <Button icon="wallet" onClick={() => { setModal('wallet'); setToolsOpen(false); }}>预算 · 已耗 ¥{project.spent.toFixed(2)}</Button>
                <Button icon="cube" onClick={() => { setModal('market'); setToolsOpen(false); }}>模型广场</Button>
                <Button icon="download" onClick={() => { exportBackup(); setToolsOpen(false); }}>导出工程 JSON</Button>
                <Button icon="fullscreen" onClick={() => { setImmersive(true); setToolsOpen(false); }}>沉浸创作</Button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="studio-flowbar">
        <nav className="wb-viewtabs" aria-label="制作流程">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              className={`wb-viewtab${view === v.id ? ' is-active' : ''}`}
              aria-current={view === v.id ? 'page' : undefined}
              onClick={() => {
                if (v.id === 'theatre') setTheatreStart(selectedId);
                setView(v.id);
              }}
            >
              <Icon name={v.icon} size={14} />
              {v.label}
            </button>
          ))}
        </nav>
        <div className="studio-flow-tools">
          {coverage && (
            <button type="button" className="studio-coverage" onClick={() => setModal('export')}>
              <span>成片 <strong>{coverage.adopted}/{coverage.reachable.length}</strong></span>
              <span className="studio-coverage-track"><i style={{ width: `${coverage.reachable.length ? coverage.adopted / coverage.reachable.length * 100 : 0}%` }} /></span>
            </button>
          )}
          {view !== 'theatre' && (
            <Button variant="outline" size="sm" icon="panelLeft" aria-expanded={sidePanel === 'assets'} active={sidePanel === 'assets'}
              onClick={() => setSidePanel((panel) => panel === 'assets' ? null : 'assets')}>资产库</Button>
          )}
          {showInspector && (
            <Button variant="outline" size="sm" icon="panelRight" aria-expanded={sidePanel === 'inspector'} active={sidePanel === 'inspector'}
              onClick={() => setSidePanel((panel) => panel === 'inspector' ? null : 'inspector')}>场次属性</Button>
          )}
        </div>
      </div>

      {immersive && (
        <div className="immersive-nav">
          <button type="button" className="btn btn-ghost btn-sm" onClick={leave}>项目库</button>
          <span className="immersive-title ellipsis">{project.title}</span>
          <div className="wb-viewtabs">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" className={`wb-viewtab${view === v.id ? ' is-active' : ''}`} onClick={() => { if (v.id === 'theatre') setTheatreStart(selectedId); setView(v.id); }}>
                <Icon name={v.icon} size={13} /> {v.label}
              </button>
            ))}
          </div>
          <div className="spacer" />
          <IconButton icon="undo" label="撤销" onClick={undo} disabled={pastCount === 0} />
          <IconButton icon="redo" label="重做" onClick={redo} disabled={futureCount === 0} />
          <button type="button" className={`health-badge${healthy ? ' is-healthy' : ' is-danger'}`} onClick={() => setModal('balance')}>
            {healthy ? `${lint.reachableEndings}/${lint.totalEndings} 结局` : `${deadlockCount} 死锁`}
          </button>
          <Button size="sm" variant="ghost" icon="spark" onClick={() => setModal('pipeline')}>AI 管线</Button>
          <Button size="sm" variant="ghost" icon="layers" onClick={() => setQueueOpen((v) => !v)}>队列</Button>
          <Button size="sm" variant="outline" icon="download" onClick={() => setModal('export')}>导出</Button>
          <Button size="sm" variant="primary" icon="exitFullscreen" onClick={() => setImmersive(false)}>退出沉浸</Button>
        </div>
      )}

      {view === 'director' && !immersive && <Filmstrip selectedId={selectedNode?.id} onSelect={setSelectedId} />}

      <div className="wb-main">
        {panelVisible && <button className="wb-panel-scrim" type="button" aria-label="关闭侧栏" onClick={() => setSidePanel(null)} />}
        {view !== 'theatre' && sidePanel === 'assets' && (
          <AssetVault onOpenMarket={() => setModal('market')} onClose={() => setSidePanel(null)} />
        )}
        <div className={`wb-content${view === 'theatre' ? ' is-theatre' : ''}`}>
          {view === 'topology' && (
            <TopologyCanvas
              selectedId={selectedId}
              onSelect={setSelectedId}
              onOpenDirector={(id) => { setSelectedId(id); setView('director'); }}
              onPreview={openPreview}
              lint={lint}
            />
          )}
          {view === 'director' && selectedNode && (
            <DirectorStage node={selectedNode} onSelect={setSelectedId} />
          )}
          {view === 'script' && (
            <ScriptView
              lint={lint}
              onLocate={(id) => { setSelectedId(id); setView('topology'); }}
              onEdit={(id) => { setSelectedId(id); setView('director'); }}
              onPreview={openPreview}
            />
          )}
          {view === 'theatre' && <LiveTheatre startNodeId={theatreStart || selectedId} />}
        </div>
        {showInspector && sidePanel === 'inspector' && selectedNode && (
          <NodeInspector node={selectedNode} lint={lint} onClose={() => setSidePanel(null)} />
        )}
      </div>

      {queueOpen && <RenderQueuePopover open onClose={() => setQueueOpen(false)} onLocate={(nodeId) => { setSelectedId(nodeId); setView('director'); setQueueOpen(false); }} />}

      <AiPipelineModal
        open={modal === 'pipeline'}
        onClose={() => setModal(null)}
        project={project}
        onOpenWallet={() => setModal('wallet')}
      />
      <ModelMarketplace
        open={modal === 'market'}
        onClose={() => setModal(null)}
        project={project}
        onBind={bindModel}
      />
      <BalanceModal
        open={modal === 'balance'}
        onClose={() => setModal(null)}
        project={project}
        lint={lint}
        onLocate={(id) => { setSelectedId(id); setView('director'); }}
        onPreview={() => { setTheatreStart(project.entryNodeId); setView('theatre'); setModal(null); }}
      />
      <ExportModal open={modal === 'export'} onClose={() => setModal(null)} project={project} lint={lint}
        onLocate={(id) => { setSelectedId(id); setView('director'); setModal(null); }}
        onPreview={() => { setTheatreStart(project.entryNodeId); setView('theatre'); setModal(null); }}
      />
      {quality && (
        <QualityCenterModal
          open={qualityOpen}
          onClose={() => setQualityOpen(false)}
          report={quality}
          onLocate={(nodeId) => { setSelectedId(nodeId); setView('director'); setQualityOpen(false); }}
        />
      )}
      <WalletModal open={modal === 'wallet'} onClose={() => setModal(null)} project={project} />
    </div>
  );
}

export default function Workbench() {
  return (
    <RenderQueueProvider>
      <WorkbenchInner />
    </RenderQueueProvider>
  );
}
