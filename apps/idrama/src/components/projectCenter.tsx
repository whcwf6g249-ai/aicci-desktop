import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSummary, StoryProject } from '../types';
import {
  cloneProjectForImport,
  deleteProjectData,
  exportProjectJson,
  listProjectSummaries,
  loadProject,
  saveProject,
} from '../lib/storage';
import { useStudio } from '../state/studioContext';
import { downloadBlob, generatePosterDataUrl } from '../lib/media';
import { getServerState, serverBase, subscribeServerState, syncFromServer, type ServerState } from '../lib/serverSync';
import { navigate } from '../app';
import { Badge, Button, ConfirmDialog, EmptyState, Icon, IconButton, MediaImg } from './ui/ui';
import ModelMarketplace from './modelMarketplace';
import { CreateProjectModal, IdeaModal, WalletModal } from './hubModals';
import { fetchLlmStatus, type LlmStatus } from '../lib/llmClient';

function formatRelative(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export default function ProjectCenter() {
  const { toast } = useStudio();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [theme, setTheme] = useState(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  const [importing, setImporting] = useState(false);
  const [serverState, setServerState] = useState<ServerState>(getServerState());
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const refresh = () => setProjects(listProjectSummaries());

  useEffect(() => {
    refresh();
    const unsubscribe = subscribeServerState(setServerState);
    void syncFromServer().then((result) => {
      if (result.imported || result.pushed) refresh();
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchLlmStatus().then((status) => {
      if (alive) setLlmStatus(status);
    });
    return () => { alive = false; };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) =>
      `${p.title} ${p.genre} ${p.synopsis}`.toLowerCase().includes(q),
    );
  }, [projects, search]);

  const stats = useMemo(() => {
    const totalNodes = projects.reduce((s, p) => s + p.nodeCount, 0);
    const totalEndings = projects.reduce((s, p) => s + p.endingCount, 0);
    return { totalNodes, totalEndings };
  }, [projects]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (next === 'light') document.documentElement.dataset.theme = 'light';
    else delete document.documentElement.dataset.theme;
    localStorage.setItem('idrama:theme', next);
  };

  const commitRename = () => {
    if (!renaming) return;
    const title = renaming.value.trim();
    if (!title) {
      setRenaming(null);
      return;
    }
    const project = loadProject(renaming.id);
    if (project) {
      project.title = title.slice(0, 160);
      project.revision += 1;
      project.updatedAt = Date.now();
      saveProject(project);
      toast('剧名已更新', 'success');
      refresh();
    }
    setRenaming(null);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    deleteProjectData(deleteTarget.id);
    setDeleteTarget(null);
    refresh();
    toast('已删除工程，归档媒体素材仍保留在本地资产存储中', 'success');
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const project: StoryProject = cloneProjectForImport(parsed);
      if (!project.entryNodeId && project.nodes[0]) project.entryNodeId = project.nodes[0].id;
      saveProject(project);
      toast('工程 JSON 导入成功，已分配全新项目 ID', 'success');
      navigate(`/interactive-drama/${project.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '工程 JSON 解析失败', 'error');
    } finally {
      setImporting(false);
    }
  };

  const fallbackCover = (p: ProjectSummary) =>
    p.coverUrl || generatePosterDataUrl(p.title, p.genre, p.id, 'card');

  const exportProject = (summary: ProjectSummary) => {
    const project = loadProject(summary.id);
    if (!project) {
      toast('工程读取失败，可能已被删除', 'error');
      return;
    }
    const safe = project.title.replace(/[\\/:*?"<>|]/g, '_');
    downloadBlob(new Blob([exportProjectJson(project)], { type: 'application/json' }), `${safe}.project.json`);
    toast('已导出工程 JSON 备份', 'success');
  };

  return (
    <div className="hub-shell studio-hub">
      <header className="hub-top">
        <div className="hub-brand">
          <div className="brand-mark">
            <span className="brand-dot" />
            ID
          </div>
          <div>
            <div className="hub-brand-title">
              互动剧导演工坊
              <Badge tone="amber">{projects.length} 部</Badge>
              <span
                className={`server-status${serverState.online ? ' is-online' : ''}`}
                title={`API：${serverBase()}${serverState.lastError ? ` · ${serverState.lastError}` : ''}`}
              >
                <span className={`dot ${serverState.online ? 'dot-green' : 'dot-gray'}`} />
                {serverState.online ? '服务已连接' : '本地模式'}
              </span>
            </div>

          </div>
        </div>
        <div className="hub-top-tools">
          <div className="hub-search">
            <Icon name="search" size={14} />
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索互动剧名、题材或剧情简介…"
            />
            {search && (
              <button type="button" className="hub-search-clear" onClick={() => setSearch('')}>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
          <Button variant="ghost" icon="cube" onClick={() => setMarketOpen(true)}>
            模型广场
          </Button>
          <Button variant="ghost" icon="wallet" onClick={() => setWalletOpen(true)}>
            钱包
          </Button>
          <IconButton icon={theme === 'dark' ? 'eye' : 'eyeOff'} label="切换明暗主题" onClick={toggleTheme} />
          <Button variant="outline" icon="plus" onClick={() => setCreateOpen(true)}>新建工程</Button>
        </div>
      </header>

      <main className="hub-main">
        <section className="hub-hero" aria-labelledby="studio-heading">
          <div className="hub-hero-still" aria-hidden="true" />
          <div className="hub-hero-copy">
            <h1 id="studio-heading">写下一场戏，<br />让观众选下一幕<span>。</span></h1>
            <p>编写分支剧情，制作镜头，发布可试玩的互动剧。</p>
            <div className="hub-hero-actions">
              <Button variant="primary" size="lg" icon="spark" onClick={() => setIdeaOpen(true)}>用 AI 写新剧</Button>
              <Button variant="outline" size="lg" icon="layers" onClick={() => setCreateOpen(true)}>从官方演示模板或空白创建</Button>
            </div>
          </div>
        </section>

        <div className="studio-library-bar">
          <div className="studio-library-actions">
            <Button variant="ghost" icon="book" onClick={() => navigate('/adaptation/new')}>改编已有剧本</Button>
            <Button variant="ghost" icon="folder" disabled={importing} onClick={() => importRef.current?.click()}>
              {importing ? '正在导入…' : '导入工程 JSON'}
            </Button>
          </div>
          <div className="studio-library-stats">
            <span><b>{projects.length}</b> 部工程</span>
            <span><b>{stats.totalNodes}</b> 个场次</span>
            <span><b>{stats.totalEndings}</b> 个结局</span>
            <span className="studio-text-service"><i className={llmStatus?.configured && !llmStatus.offline ? 'is-ready' : ''} />
              {llmStatus === null ? '编剧服务检测中' : llmStatus.configured && !llmStatus.offline ? 'AI 编剧已连接' : 'AI 编剧未连接'}
            </span>
          </div>
        </div>

        <section className="project-section">
          <div className="section-head">
            <div>
              <h2>我的互动剧</h2>
              <span className="muted small">{filtered.length} / {projects.length} 部工程</span>
            </div>
            <div className="row">
              <Button variant="ghost" size="sm" icon="refresh" onClick={refresh}>
                刷新
              </Button>
              <Button variant="outline" size="sm" icon="plus" onClick={() => setCreateOpen(true)}>
                新建工程
              </Button>
            </div>
          </div>

          {projects.length === 0 ? (
            <div className="hub-empty">
              <EmptyState
                icon="film"
                title="还没有互动剧工程"
                description="选择一个样片熟悉分支，也可以从自己的故事开始。"
                action={
                  <div className="row wrap" style={{ justifyContent: 'center' }}>
                    <Button variant="primary" icon="spark" onClick={() => setIdeaOpen(true)}>
                      AI 一句话裂变
                    </Button>
                    <Button variant="outline" icon="layers" onClick={() => setCreateOpen(true)}>
                      选择样片
                    </Button>
                  </div>
                }
              />
            </div>
          ) : (
            <div className="project-grid">
              {filtered.map((p) => {
                const over = p.budgetCap > 0 && p.spent >= p.budgetCap;
                return (
                  <article key={p.id} className="project-card" onClick={() => navigate(`/interactive-drama/${p.id}`)}>
                    <div className="project-cover">
                      <MediaImg src={fallbackCover(p)} alt={p.title} />
                      <div className="project-cover-top">
                        <Badge tone={p.aspect === '9:16' ? 'cyan' : p.aspect === '16:9' ? 'amber' : 'blue'}>{p.aspect}</Badge>
                        <div className="row" style={{ gap: 2 }}>
                          <IconButton
                            icon="download"
                            label="导出工程 JSON 备份"
                            onClick={(e) => {
                              e.stopPropagation();
                              exportProject(p);
                            }}
                          />
                          <IconButton
                            icon="edit"
                            label="重命名剧集"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenaming({ id: p.id, value: p.title });
                            }}
                          />
                          <IconButton
                            icon="trash"
                            label="删除项目"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(p);
                            }}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="project-card-body">
                      <div className="project-title-row">
                        {renaming?.id === p.id ? (
                          <input
                            autoFocus
                            className="input input-sm"
                            value={renaming.value}
                            maxLength={160}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenaming({ ...renaming, value: e.target.value })}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename();
                              if (e.key === 'Escape') setRenaming(null);
                            }}
                          />
                        ) : (
                          <h3><button type="button" className="studio-project-open" onClick={(event) => {
                            event.stopPropagation();
                            navigate(`/interactive-drama/${p.id}`);
                          }}>{p.title}</button></h3>
                        )}
                      </div>
                      <div className="project-genre">{p.genre}</div>
                      <p className="project-synopsis">{p.synopsis}</p>
                      <div className="project-badges">
                        <Badge tone="neutral">{p.nodeCount} 节点</Badge>
                        <Badge tone={p.endingCount > 0 ? 'green' : 'rose'}>{p.endingCount} 结局</Badge>
                        <span className="muted small">更新于 {formatRelative(p.updatedAt)}</span>
                      </div>
                    </div>
                    <div className="project-card-foot">
                      <div className={`project-budget${over ? ' is-over' : ''}`}>
                        <div className="row" style={{ justifyContent: 'space-between' }}>
                          <span className="small muted">已消耗</span>
                          <span className="mono small">
                            ¥{p.spent.toFixed(2)} / {p.budgetCap > 0 ? `¥${p.budgetCap.toFixed(2)}` : '不限预算'}
                          </span>
                        </div>
                        <div className="budget-bar">
                          <span style={{ width: `${p.budgetCap > 0 ? Math.min(100, (p.spent / p.budgetCap) * 100) : 2}%` }} />
                        </div>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        icon="play"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/interactive-drama/${p.id}`);
                        }}
                      >
                        导演台
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <footer className="hub-footer">
          <span>互动剧导演工坊 · 本地全栈模式 · 工程自动同步到 SQLite（后端启动时）</span>
          <span className="row" style={{ gap: 14 }}>
            <span><span className="kbd">Ctrl</span> + <span className="kbd">K</span> 快速新建</span>
            <span>{serverState.online ? `服务端 ${serverBase()}` : '离线可用 · 数据保存在浏览器'}</span>
          </span>
        </footer>
      </main>

      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={(e) => void importJson(e.target.files?.[0])} />
      <CreateProjectModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <IdeaModal open={ideaOpen} onClose={() => setIdeaOpen(false)} />
      <ModelMarketplace open={marketOpen} onClose={() => setMarketOpen(false)} />
      <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="确认删除工程？"
        danger
        confirmText="删除项目"
        message={
          <>
            确认删除《{deleteTarget?.title}》？已归档在资产库中的音视频素材仍会安全保留。
            <br />
            <span className="muted small">删除瞬间会自动取消该项目名下所有排队 / 渲染中的异步任务，防止后台继续产生扣费。</span>
          </>
        }
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
