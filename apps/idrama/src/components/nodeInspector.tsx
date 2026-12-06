import React, { useMemo, useState } from 'react';
import type { LintReport, StoryNode, Take } from '../types';
import { NODE_TYPE_META, QUALITY_META, SHOT_TYPE_META, VIDEO_MODE_META } from '../constants';
import { useStudio } from '../state/studioContext';
import { useRenderQueue } from '../state/renderQueueStore';
import { nodeIssues } from '../lib/linter';
import { Badge, Button, Icon, IconButton, MediaImg, Segmented } from './ui/ui';
import { BranchEditor, ShotSettings } from './editors/branchEditor';
import { DialogueEditor } from './editors/dialogueEditor';
import { PromptEditor } from './editors/promptEditor';

type Tab = 'meta' | 'visual' | 'dialogue' | 'branch';

export default function NodeInspector({
  node,
  lint,
  onClose,
}: {
  node: StoryNode;
  lint: LintReport;
  onClose: () => void;
}) {
  const { project, updateNode, setNodeType, setEntryNode, setNodeChapter, addChapter } = useStudio();
  const { enqueue } = useRenderQueue();
  const [tab, setTab] = useState<Tab>('meta');
  const issues = useMemo(() => nodeIssues(lint, node.id), [lint, node.id]);
  if (!project) return null;
  const meta = NODE_TYPE_META[node.type];

  const enqueueTTS = (lineId?: string) => {
    const result = enqueue({
      type: 'node_tts',
      targetId: node.id,
      targetLabel: `${node.title}${lineId ? ' · 台词' : ' · 整场配音'}`,
      nodeId: node.id,
      lineId,
      payload: { durationSec: node.durationSec },
    });
    if (!result.ok) return;
  };

  return (
    <aside className="inspector" aria-label="场次属性">
      <header className="inspector-head">
        <div className="inspector-title-row">
          <span className="node-type-dot" style={{ background: meta.color }} />
          <input
            className="inspector-title-input"
            value={node.title}
            onChange={(e) => updateNode(node.id, { title: e.target.value }, `node:${node.id}:title`)}
          />
          <IconButton
            icon="star"
            label="设为全剧起点"
            active={project.entryNodeId === node.id}
            onClick={() => setEntryNode(node.id)}
          />
          <IconButton icon="close" label="收起属性栏" onClick={onClose} />
        </div>
        <div className="inspector-sub">
          <Badge tone={node.type === 'ending' ? 'green' : node.type === 'ai_dialogue' ? 'violet' : node.type === 'investigation' ? 'amber' : 'blue'}>
            {meta.inspector}
          </Badge>
          {project.entryNodeId === node.id && <Badge tone="amber">起点</Badge>}
          {issues.length > 0 && (
            <Badge tone={issues.some((i) => i.level === 'error') ? 'rose' : 'amber'}>
              {issues.length} 项体检提示
            </Badge>
          )}
        </div>
      </header>

      <div className="inspector-tabs">
        {[
          { id: 'meta', label: '场次' },
          { id: 'visual', label: '画面' },
          { id: 'dialogue', label: `台词 (${node.dialogue.length})` },
          { id: 'branch', label: '分支' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={`inspector-tab${tab === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id as Tab)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="inspector-body scroll-y">
        {issues.length > 0 && (
          <div className="issue-list">
            {issues.map((issue, idx) => (
              <div key={idx} className={`issue-item is-${issue.level}`}>
                <Icon name="alert" size={13} />
                <div>
                  <div>{issue.message}</div>
                  {issue.detail && <div className="issue-detail">{issue.detail}</div>}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'meta' && (
          <div className="inspector-section">
            <label className="field">
              <span className="field-label">场次交互类型</span>
              <select className="select" value={node.type} onChange={(e) => setNodeType(node.id, e.target.value as StoryNode['type'])}>
                {(Object.keys(NODE_TYPE_META) as Array<keyof typeof NODE_TYPE_META>).map((t) => (
                  <option key={t} value={t}>
                    {NODE_TYPE_META[t].inspector}
                  </option>
                ))}
              </select>
            </label>
            <div className="inspector-row">
              <label className="field">
                <span className="field-label">所属分幕</span>
                <select className="select select-sm" value={node.chapterId} onChange={(e) => setNodeChapter(node.id, e.target.value)}>
                  {project.chapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <Button size="sm" variant="ghost" icon="plus" onClick={addChapter}>
                新幕
              </Button>
            </div>
            <ShotSettings node={node} project={project} onChange={(patch) => updateNode(node.id, patch)} />
            <div className="inspector-stats">
              <div><span>首帧</span><b>{node.keyframeUrl ? '已就绪' : '待生成'}</b></div>
              <div><span>视频</span><b>{node.videoUrl ? '已就绪' : '待生成'}</b></div>
              <div><span>台词</span><b>{node.dialogue.length} 句</b></div>
              <div><span>候选镜次</span><b>{node.takes.length} 条</b></div>
            </div>
          </div>
        )}

        {tab === 'visual' && (
          <div className="inspector-section">
            <div className="visual-head">
              <div className="visual-thumb">
                <MediaImg src={node.keyframeUrl} alt={node.title} />
                <span className="visual-thumb-label">{SHOT_TYPE_META[node.shotType].label}</span>
              </div>
              <div className="col" style={{ gap: 6, flex: 1 }}>
                <Segmented
                  size="sm"
                  value={node.videoMode}
                  onChange={(v) => updateNode(node.id, { videoMode: v as StoryNode['videoMode'] })}
                  options={[
                    { value: 'r2v_multishot', label: '多镜实拍' },
                    { value: 'i2v_keyframe', label: '首帧过渡' },
                  ]}
                />
                <div className="muted tiny">{VIDEO_MODE_META[node.videoMode].full}</div>
                <div className="row wrap" style={{ gap: 4 }}>
                  <Badge tone="neutral">{node.quality.toUpperCase()}</Badge>
                  <Badge tone="neutral">{node.durationSec}s</Badge>
                  <Badge tone="neutral">{node.cameraMotion}</Badge>
                </div>
              </div>
            </div>
            <div className="field">
              <span className="field-label">首帧构图词 <span className="field-hint">@ 可引用角色 / 场景 / 首尾帧</span></span>
              <PromptEditor
                value={node.imagePrompt}
                onChange={(v) => updateNode(node.id, { imagePrompt: v }, `node:${node.id}:imagePrompt`)}
                project={project}
                node={node}
                rows={3}
              />
            </div>
            <div className="field">
              <span className="field-label">视频调度词 <span className="field-hint">1.0 倍常速，按时间片写动作</span></span>
              <PromptEditor
                value={node.videoPrompt}
                onChange={(v) => updateNode(node.id, { videoPrompt: v }, `node:${node.id}:videoPrompt`)}
                project={project}
                node={node}
                rows={5}
              />
            </div>
            <div className="settings-grid">
              <label className="field">
                <span className="field-label">画质</span>
                <select className="select select-sm" value={node.quality} onChange={(e) => updateNode(node.id, { quality: e.target.value as StoryNode['quality'] })}>
                  {(Object.keys(QUALITY_META) as Array<keyof typeof QUALITY_META>).map((q) => (
                    <option key={q} value={q}>{QUALITY_META[q].label} · {QUALITY_META[q].size}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">表演张力</span>
                <select className="select select-sm" value={node.actingIntensity} onChange={(e) => updateNode(node.id, { actingIntensity: e.target.value as StoryNode['actingIntensity'] })}>
                  <option value="restrained">内敛克制</option>
                  <option value="natural">自然电影感</option>
                  <option value="dramatic">短剧高张力</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">镜头节奏</span>
                <select className="select select-sm" value={node.motionStyle} onChange={(e) => updateNode(node.id, { motionStyle: e.target.value as StoryNode['motionStyle'] })}>
                  <option value="steady">稳定硬切</option>
                  <option value="motivated">动机推进</option>
                  <option value="dynamic">手持高动感</option>
                </select>
              </label>
            </div>
            <TakesBin node={node} />
          </div>
        )}

        {tab === 'dialogue' && (
          <DialogueEditor
            node={node}
            project={project}
            onChange={(patch) => updateNode(node.id, patch)}
            onEnqueueTTS={enqueueTTS}
          />
        )}

        {tab === 'branch' && (
          <BranchEditor
            node={node}
            project={project}
            onChange={(patch) => updateNode(node.id, patch)}
            onCreateDownstream={() => undefined}
          />
        )}
      </div>
    </aside>
  );
}

function TakesBin({ node }: { node: StoryNode }) {
  const { updateNode, toast } = useStudio();
  const [filter, setFilter] = useState<'all' | Take['kind']>('all');
  const takes = node.takes.filter((t) => filter === 'all' || t.kind === filter);
  return (
    <div className="takes-bin">
      <div className="takes-head">
        <span className="section-label">候选镜次收纳 ({node.takes.length})</span>
        <Segmented
          size="sm"
          value={filter}
          onChange={(v) => setFilter(v as 'all' | Take['kind'])}
          options={[
            { value: 'all', label: '全部' },
            { value: 'keyframe', label: '首帧' },
            { value: 'video', label: '视频' },
            { value: 'tts', label: '配音' },
          ]}
        />
      </div>
      <div className="takes-grid">
        {takes.slice(0, 12).map((take) => (
          <div key={take.id} className="take-card">
            {take.kind === 'tts' ? (
              <div className="take-tts">
                <Icon name="mic" size={18} />
                <span className="mono">{((take.durationMs || 0) / 1000).toFixed(1)}s</span>
              </div>
            ) : (
              <MediaImg src={take.thumbnailUrl || take.url} alt="镜次" />
            )}
            <div className="take-meta">
              <span className="mono tiny">{new Date(take.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}</span>
              <button
                type="button"
                onClick={() => {
                  if (take.kind === 'keyframe') updateNode(node.id, { keyframeUrl: take.url, producedModel: take.model });
                  else if (take.kind === 'video') updateNode(node.id, { videoUrl: take.url, videoProducedModel: take.model, videoHasNativeAudio: take.hasNativeAudio, ...(take.durationMs ? { durationSec: take.durationMs / 1000 } : {}) });
                  toast('已采用该镜次', 'success');
                }}
              >
                采用
              </button>
            </div>
          </div>
        ))}
        {takes.length === 0 && <div className="muted small">暂无候选镜次，连抽或生成后会自动归档。</div>}
      </div>
    </div>
  );
}
