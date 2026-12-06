import React, { useMemo, useState } from 'react';
import type { StoryProject } from '../types';
import { getModel, quoteJob } from '../data/models';
import { buildProjectFromScript } from '../lib/aiGenerator';
import { saveProject } from '../lib/storage';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { JOB_STATUS_LABEL, jobTypeLabel } from '../data/jobMeta';
import { navigate } from '../app';
import { Badge, Button, Icon, Modal, Segmented } from './ui/ui';
import { IdeaModal } from './hubModals';

type Tab = 'idea' | 'script' | 'batch';

export default function AiPipelineModal({
  open,
  onClose,
  project: initialProject,
  onOpenWallet,
}: {
  open: boolean;
  onClose: () => void;
  project: StoryProject | null;
  onOpenWallet: () => void;
}) {
  const { toast, project } = useStudio();
  const { jobs, enqueueMany, videoStatus } = useRenderQueue();
  const [tab, setTab] = useState<Tab>('batch');
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [aspect, setAspect] = useState<'16:9' | '9:16' | '1:1'>('9:16');
  const [endings, setEndings] = useState(3);
  const [script, setScript] = useState('');
  const [scriptTitle, setScriptTitle] = useState('');
  const [running, setRunning] = useState(false);
  const [scope, setScope] = useState('all');
  const [banner, setBanner] = useState<string | null>(null);

  const activeProject = project || initialProject;

  const scopedNodes = useMemo(() => {
    if (!activeProject) return [];
    if (scope === 'all') return activeProject.nodes;
    return activeProject.nodes.filter((n) => n.chapterId === scope);
  }, [activeProject, scope]);

  const models = activeProject
    ? {
        image: getModel(activeProject.defaults.imageModel, 'image'),
        tts: getModel(activeProject.defaults.ttsModel, 'audio'),
        music: getModel(activeProject.defaults.musicModel, 'audio'),
      }
    : null;

  const estimates = useMemo(() => {
    if (!activeProject || !models) return { step2: 0, step3: 0, step4: 0 };
    const step2 =
      activeProject.characters.length * quoteJob({ type: 'character_image', model: models.image }) +
      activeProject.scenes.length * quoteJob({ type: 'scene_image', model: models.image });
    let step3 = 0;
    const step4 = scopedNodes.length * (videoStatus?.quote || 0);
    for (const node of scopedNodes) {
      step3 += quoteJob({ type: 'node_keyframe', model: models.image, quality: node.quality });
      const chars = node.dialogue.reduce((s, d) => s + d.text.length, 0);
      if (chars) step3 += quoteJob({ type: 'node_tts', model: models.tts, textLength: chars });
    }
    return { step2: round(step2), step3: round(step3), step4: round(step4) };
  }, [activeProject, models, scopedNodes, videoStatus?.quote]);

  if (!activeProject) return null;

  const remaining = activeProject.budgetCap > 0 ? Math.max(0, activeProject.budgetCap - activeProject.spent) : Infinity;

  const submitStep2 = () => {
    const inputs = [
      ...activeProject.characters.map((c) => ({
        type: 'character_image' as const,
        targetId: c.id,
        targetLabel: `${c.name} 定妆照`,
        modelId: activeProject.defaults.imageModel,
      })),
      ...activeProject.scenes.map((s) => ({
        type: 'scene_image' as const,
        targetId: s.id,
        targetLabel: `${s.name} 场景基准`,
        modelId: activeProject.defaults.imageModel,
      })),
    ];
    const res = enqueueMany(inputs);
    if (!res.ok) {
      setBanner(res.error || '提交失败');
      toast(res.error || '提交失败', 'error');
    } else {
      setBanner(null);
      toast(`Step 2 已提交 ${inputs.length} 个锁卡任务，合计 ¥${res.total.toFixed(2)}`, 'success');
    }
  };

  const submitStep3 = () => {
    const inputs = scopedNodes.flatMap((node) => {
      const list: Parameters<typeof enqueueMany>[0] = [
        {
          type: 'node_keyframe',
          targetId: node.id,
          targetLabel: `${node.title} · 首帧`,
          nodeId: node.id,
          modelId: activeProject.defaults.imageModel,
          payload: { quality: node.quality },
        },
      ];
      if (node.dialogue.some((d) => d.text.trim())) {
        list.push({
          type: 'node_tts',
          targetId: node.id,
          targetLabel: `${node.title} · 情绪配音`,
          nodeId: node.id,
          modelId: activeProject.defaults.ttsModel,
        });
      }
      return list;
    });
    const res = enqueueMany(inputs);
    if (!res.ok) {
      setBanner(res.error || '提交失败');
      toast(res.error || '提交失败', 'error');
    } else {
      setBanner(null);
      toast(`Step 3 已提交 ${inputs.length} 个有声分镜任务，合计 ¥${res.total.toFixed(2)}`, 'success');
    }
  };

  const submitStep4 = () => {
    const inputs = scopedNodes.map((node) => ({
      type: 'node_video' as const,
      targetId: node.id,
      targetLabel: `${node.title} · 视频切片`,
      nodeId: node.id,
      modelId: activeProject.defaults.videoModel,
      payload: { durationSec: node.durationSec, quality: node.quality, videoMode: node.videoMode },
    }));
    const res = enqueueMany(inputs);
    if (!res.ok) {
      setBanner(res.error || '提交失败');
      toast(res.error || '提交失败', 'error');
    } else {
      setBanner(null);
      toast(`Step 4 已提交 ${inputs.length} 个视频切片任务，合计 ¥${res.total.toFixed(2)}`, 'success');
    }
  };

  const createFromScript = () => {
    if (!script.trim()) {
      toast('请粘贴或上传剧本正文', 'warning');
      return;
    }
    setRunning(true);
    window.setTimeout(() => {
      const { project: next } = buildProjectFromScript({ text: script, title: scriptTitle || undefined, aspect: aspect === '1:1' ? '9:16' : aspect, endingCount: endings });
      saveProject(next);
      setRunning(false);
      onClose();
      navigate(`/interactive-drama/${next.id}`);
    }, 1200);
  };

  if (ideaOpen) {
    return <IdeaModal open={open} onClose={() => setIdeaOpen(false)} onProjectOpen={() => {
      setIdeaOpen(false);
      onClose();
    }} />;
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={
        <span className="row">
          <Icon name="spark" size={18} /> 四步渐进式 AI 创作管线
        </span>
      }
      subtitle={
        <span className="row wrap" style={{ gap: 10 }}>
          <span className="muted">Step 1 裂变拆解 → Step 2 锁卡定妆 → Step 3 有声分镜试玩 → Step 4 分幕视频冲印</span>
          <Badge tone="amber">先跑通有声分镜，再烧视频算力</Badge>
        </span>
      }
    >
      <div className="pipeline-tabs">
        <Segmented
          value={tab}
          onChange={(v) => v === 'idea' ? setIdeaOpen(true) : setTab(v as Tab)}
          options={[
            { value: 'batch', label: `当前剧集批处理 (${activeProject.title})` },
            { value: 'idea', label: '一句话裂变新剧本' },
            { value: 'script', label: '导入长剧本 (.txt/.md)' },
          ]}
        />
        <div className="spacer" />
        <Button size="sm" variant="ghost" icon="wallet" onClick={onOpenWallet}>账户充值</Button>
      </div>

      {banner && <div className="pipeline-banner is-error"><Icon name="alert" size={13} /> {banner}</div>}

      {tab === 'batch' && (
        <div className="batch-pane">
          <div className="batch-top">
            <label className="field" style={{ maxWidth: 300 }}>
              <span className="field-label">批处理范围</span>
              <select className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="all">全剧所有分幕 ({activeProject.nodes.length} 场)</option>
                {activeProject.chapters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({activeProject.nodes.filter((n) => n.chapterId === c.id).length} 场)
                  </option>
                ))}
              </select>
            </label>
            <div className="batch-budget">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="muted small">预算水位</span>
                <span className="mono small">
                  已耗 ¥{activeProject.spent.toFixed(2)} / {activeProject.budgetCap > 0 ? `¥${activeProject.budgetCap.toFixed(2)}` : '不限'}
                </span>
              </div>
              <div className="budget-bar">
                <span style={{ width: `${activeProject.budgetCap > 0 ? Math.min(100, (activeProject.spent / activeProject.budgetCap) * 100) : 2}%` }} />
              </div>
              <div className="muted tiny">剩余可用 ¥{Number.isFinite(remaining) ? remaining.toFixed(2) : '不限'} · 入队 + 派发双重硬门禁</div>
            </div>
            <div className="batch-quote">
              <span className="section-label">实时试算</span>
              <span className="mono">分镜 ≈ ¥{estimates.step3.toFixed(2)} · 视频 ≈ ¥{estimates.step4.toFixed(2)}</span>
            </div>
          </div>

          <div className="step-cards">
            <div className="step-card">
              <div className="step-head">
                <span className="step-badge">Step 2</span>
                <span className="step-title">锁卡定妆</span>
                <div className="spacer" />
                <Badge tone="amber">≈ ¥{estimates.step2.toFixed(2)}</Badge>
              </div>
              <p>为全剧 {activeProject.characters.length} 位角色提交定妆照，为 {activeProject.scenes.length} 个场景提交无人纯空间基准图，一次性锁死五官常服与主光源。</p>
              <ul className="step-list">
                <li>角色定妆 {activeProject.characters.length} 张</li>
                <li>场景空镜 {activeProject.scenes.length} 张</li>
              </ul>
              <Button variant="outline" icon="users" onClick={submitStep2} disabled={!activeProject.characters.length && !activeProject.scenes.length}>
                生成定妆与场景卡
              </Button>
            </div>
            <div className="step-card is-featured">
              <div className="step-head">
                <span className="step-badge">Step 3</span>
                <span className="step-title">有声分镜</span>
                <div className="spacer" />
                <Badge tone="cyan">≈ ¥{estimates.step3.toFixed(2)}</Badge>
              </div>
              <p>为本范围 {scopedNodes.length} 场戏合成电影起幅首帧与全部角色情绪配音。完成后直接进「实机剧场」试玩，用不到视频 5%~8% 的成本跑通全部交互。</p>
              <ul className="step-list">
                <li>首帧 {scopedNodes.length} 张</li>
                <li>配音 {scopedNodes.filter((n) => n.dialogue.some((d) => d.text.trim())).length} 场</li>
              </ul>
              <Button variant="primary" icon="image" onClick={submitStep3}>合成首帧与配音 ({scopedNodes.length} 场)</Button>
            </div>
            <div className="step-card">
              <div className="step-head">
                <span className="step-badge">Step 4</span>
                <span className="step-title">视频切片</span>
                <div className="spacer" />
                <Badge tone="violet">{videoStatus?.available ? '提交时查询 AICCI 报价' : '等待视频服务'}</Badge>
              </div>
              <p>使用角色定妆图、场景图和分镜首帧提交后台生成。完成后自动归档到对应场次。</p>
              {!videoStatus?.available && <p className="muted">{videoStatus?.message || '等待连接视频后端'}</p>}
              <ul className="step-list">
                <li>视频 {scopedNodes.length} 条</li>
                <li>自动落入各场次镜次库</li>
              </ul>
              <Button variant="outline" icon="video" onClick={submitStep4}>批量渲染视频流 ({scopedNodes.length} 场)</Button>
            </div>
          </div>

          <div className="batch-queue">
            <div className="balance-section-head">
              <span>本项目媒体队列 ({jobs.length})</span>
              <span className="muted tiny">最近 12 条 · 视频由服务端调度</span>
            </div>
            {jobs.length === 0 ? (
              <div className="muted small">还没有排队任务。</div>
            ) : (
              <div className="pipeline-queue-list">
                {[...jobs].reverse().slice(0, 12).map((job) => (
                  <div key={job.id} className="pipeline-queue-row">
                    <span className={`dot dot-${job.status === 'completed' ? 'green' : job.status === 'failed' ? 'rose' : job.status === 'cancelled' ? 'gray' : 'cyan'}`} />
                    <span className="queue-type">{jobTypeLabel(job.type)}</span>
                    <span className="ellipsis">{job.targetLabel}</span>
                    <span className="muted tiny">{JOB_STATUS_LABEL[job.status]}</span>
                    <span className="mini-progress"><span style={{ width: `${job.progress}%` }} /></span>
                    <span className="mono tiny">{Math.round(job.progress)}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'script' && (
        <div className="pipeline-create">
          <div className="script-import-head">
            <label className="btn btn-outline btn-md" style={{ cursor: 'pointer' }}>
              <Icon name="file" size={14} /> 选择文本文件
              <input
                type="file"
                accept=".txt,.md,.markdown"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setScript((await file.text()).slice(0, 22000));
                  if (!scriptTitle) setScriptTitle(file.name.replace(/\.(txt|md|markdown)$/i, ''));
                }}
              />
            </label>
            <span className="muted small">{script.length} 字 / 上限 22,000 字</span>
          </div>
          <textarea className="textarea" rows={9} value={script} onChange={(e) => setScript(e.target.value.slice(0, 22000))} placeholder="# 剧名&#10;&#10;第一场 雨夜&#10;角色名：台词…" />
          <div className="create-config">
            <label className="field">
              <span className="field-label">指定剧名</span>
              <input className="input" value={scriptTitle} onChange={(e) => setScriptTitle(e.target.value)} placeholder="留空自动提炼" />
            </label>
            <label className="field">
              <span className="field-label">画幅比例</span>
              <select className="select" value={aspect === '1:1' ? '9:16' : aspect} onChange={(e) => setAspect(e.target.value as '16:9' | '9:16')}>
                <option value="16:9">16:9 横屏影游</option>
                <option value="9:16">9:16 竖屏短剧</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">拆解结局数</span>
              <select className="select" value={endings} onChange={(e) => setEndings(Number(e.target.value))}>
                {[2, 3, 4].map((n) => <option key={n} value={n}>{n} 个结局</option>)}
              </select>
            </label>
          </div>
          <div className="pipeline-create-foot">
            <span className="muted small">确定性本地解析器兜底，保证稳定落盘可编辑工程。</span>
            <div className="spacer" />
            <Button variant="primary" icon="wand" onClick={createFromScript} loading={running}>拆解生成互动剧工程</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
