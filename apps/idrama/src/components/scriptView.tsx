import React, { useMemo, useState } from 'react';
import type { LintReport, StoryNode, StoryProject } from '../types';
import { ENDING_TAG_META, NODE_TYPE_META } from '../constants';
import { useStudio } from '../state/studioContext';
import { detectIncomingCounts, getOutgoing } from '../lib/graph';
import { makeNode } from '../lib/projectFactory';
import { uid } from '../lib/ids';
import { Badge, Button, Icon } from './ui/ui';

export default function ScriptView({
  lint,
  onLocate,
  onEdit,
  onPreview,
}: {
  lint: LintReport;
  onLocate: (id: string) => void;
  onEdit: (id: string) => void;
  onPreview: (id: string) => void;
}) {
  const { project, updateMeta, updateNode, addNode, addChapter } = useStudio();
  const [chapterFilter, setChapterFilter] = useState<string>('all');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  if (!project) return null;

  const incoming = useMemo(() => detectIncomingCounts(project), [project]);
  const ranges = useMemo(() => {
    const map = new Map(lint.balance.nodeRanges.map((r) => [r.nodeId, r]));
    return map;
  }, [lint]);

  const orderedChapters = project.chapters.filter((c) => chapterFilter === 'all' || c.id === chapterFilter);
  let sceneIndex = 0;

  const addSceneToChapter = (chapterId: string) => {
    const chapterNodes = project.nodes.filter((n) => n.chapterId === chapterId);
    const last = chapterNodes[chapterNodes.length - 1];
    const node = makeNode({
      title: `新场次 ${chapterNodes.length + 1}`,
      type: 'video_scene',
      chapterId,
      x: (last?.x || 0) + 360,
      y: last?.y || 120,
      sceneId: last?.sceneId,
      characterIds: last?.characterIds || [],
      timeoutSeconds: 15,
      imagePrompt: last ? `${last.imagePrompt}，同一空间的新冲突` : '',
      videoPrompt: '',
    });
    addNode(node);
  };

  const rangeText = (nodeId: string): string | null => {
    const range = ranges.get(nodeId);
    if (!range) return null;
    const parts: string[] = [];
    for (const [key, value] of Object.entries(range.numeric)) {
      if (value.min !== value.max) {
        const def = project.variables.find((v) => v.key === key);
        parts.push(`${def?.label || key} [${value.min}, ${value.max}]`);
      }
    }
    for (const [key, values] of Object.entries(range.booleans)) {
      if (values.length > 1) {
        const def = project.variables.find((v) => v.key === key);
        parts.push(`${def?.label || key} 双态`);
      }
    }
    return parts.slice(0, 3).join('   ') || null;
  };

  return (
    <div className="script-view">
      <div className="script-page">
        <div className="script-cover">
          <div className="script-cover-meta">
            <span>分场剧本台本 · {project.aspect}</span>
            <span>
              {project.chapters.length} 幕 · {project.nodes.length} 场 · {lint.balance.totalPaths} 条完整路径
            </span>
          </div>
          <input
            className="script-title-input"
            value={project.title}
            onChange={(e) => updateMeta({ title: e.target.value }, 'script:title')}
          />
          <textarea
            className="script-synopsis-input"
            rows={2}
            value={project.synopsis}
            onChange={(e) => updateMeta({ synopsis: e.target.value }, 'script:synopsis')}
            placeholder="全剧故事梗概…"
          />
          <div className="script-cover-tags">
            <Badge tone="amber">{project.genre}</Badge>
            <Badge tone="neutral">{project.aspect}</Badge>
            <Badge tone={lint.errorCount ? 'rose' : 'green'}>体检 {lint.errorCount ? `${lint.errorCount} 错误` : '通过'}</Badge>
            <Badge tone="cyan">{lint.reachableEndings}/{lint.totalEndings} 结局可达</Badge>
          </div>
          <div className="script-chapters">
            <button type="button" className={`chapter-pill${chapterFilter === 'all' ? ' is-active' : ''}`} onClick={() => setChapterFilter('all')}>
              全剧 ({project.nodes.length})
            </button>
            {project.chapters.map((c) => (
              <button key={c.id} type="button" className={`chapter-pill${chapterFilter === c.id ? ' is-active' : ''}`} onClick={() => setChapterFilter(c.id)}>
                {c.title} ({project.nodes.filter((n) => n.chapterId === c.id).length})
              </button>
            ))}
            <button type="button" className="chapter-pill chapter-add" onClick={addChapter}>+ 新幕</button>
          </div>
        </div>

        {orderedChapters.map((chapter) => {
          const nodes = project.nodes.filter((n) => n.chapterId === chapter.id);
          const isCollapsed = collapsed[chapter.id];
          return (
            <section key={chapter.id} className="script-chapter">
              <div className="script-chapter-head">
                <button type="button" className="collapse-btn" onClick={() => setCollapsed({ ...collapsed, [chapter.id]: !isCollapsed })}>
                  <Icon name={isCollapsed ? 'chevronRight' : 'chevronDown'} size={13} />
                </button>
                <h2>{chapter.title}</h2>
                <span className="muted small">{nodes.length} 场</span>
                <div className="spacer" />
                <Button size="sm" variant="ghost" icon="plus" onClick={() => addSceneToChapter(chapter.id)}>
                  新增场次
                </Button>
              </div>
              {!isCollapsed &&
                nodes.map((node) => {
                  sceneIndex += 1;
                  const meta = NODE_TYPE_META[node.type];
                  const outs = getOutgoing(node);
                  const range = rangeText(node.id);
                  return (
                    <article key={node.id} className="scene-card">
                      <header className="scene-head">
                        <span className="scene-no mono">SC.{String(sceneIndex).padStart(2, '0')}</span>
                        <span className="scene-type" style={{ color: meta.color, borderColor: `${meta.color}55`, background: `${meta.color}18` }}>
                          {meta.script}
                        </span>
                        <input
                          className="scene-title-input"
                          value={node.title}
                          onChange={(e) => updateNode(node.id, { title: e.target.value }, `node:${node.id}:title`)}
                        />
                        {(incoming[node.id] || 0) >= 2 && <Badge tone="amber">收束 · {incoming[node.id]} 路</Badge>}
                        {project.entryNodeId === node.id && <Badge tone="amber">起点</Badge>}
                        <div className="spacer" />
                        <div className="scene-actions">
                          <span className="scene-media-capsule mono">
                            {node.videoUrl ? 'VIDEO' : node.keyframeUrl ? 'KEYFRAME' : 'TEXT'} · {node.durationSec}s · {node.quality.toUpperCase()}
                          </span>
                          <Button size="sm" variant="ghost" icon="branch" onClick={() => onLocate(node.id)}>拓扑定位</Button>
                          <Button size="sm" variant="ghost" icon="film" onClick={() => onEdit(node.id)}>分镜精修</Button>
                          <Button size="sm" variant="ghost" icon="play" onClick={() => onPreview(node.id)}>试玩</Button>
                        </div>
                      </header>

                      {range && <div className="scene-range">入口变量范围 <span>{range}</span></div>}

                      <div className="dialogue-flow">
                        {node.dialogue.map((line) => {
                          const speaker = project.characters.find((c) => c.id === line.speakerId);
                          const isNarrator = line.speakerId === 'narrator';
                          return (
                            <div key={line.id} className={`script-line${isNarrator ? ' is-narrator' : ''}`}>
                              <select
                                className="speaker-plain"
                                value={line.speakerId}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    dialogue: node.dialogue.map((l) => (l.id === line.id ? { ...l, speakerId: e.target.value } : l)),
                                  })
                                }
                              >
                                <option value="narrator">旁白</option>
                                {project.characters.map((c) => (
                                  <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                              </select>
                              <textarea
                                className="script-line-text"
                                rows={1}
                                value={line.text}
                                onChange={(e) =>
                                  updateNode(node.id, {
                                    dialogue: node.dialogue.map((l) => (l.id === line.id ? { ...l, text: e.target.value } : l)),
                                  }, `node:${node.id}:line:${line.id}`)
                                }
                                onInput={(e) => {
                                  if (CSS.supports('field-sizing', 'content')) return;
                                  const el = e.currentTarget;
                                  el.style.height = 'auto';
                                  el.style.height = `${el.scrollHeight}px`;
                                }}
                              />
                              {typeof line.startMs === 'number' && typeof line.endMs === 'number' && (
                                <span className="script-timecode mono">
                                  {(line.startMs / 1000).toFixed(1)}–{(line.endMs / 1000).toFixed(1)}s
                                </span>
                              )}
                              <button
                                type="button"
                                className="script-line-del"
                                title="删除台词"
                                onClick={() => updateNode(node.id, { dialogue: node.dialogue.filter((l) => l.id !== line.id) })}
                              >
                                <Icon name="close" size={11} />
                              </button>
                            </div>
                          );
                        })}
                        <button
                          type="button"
                          className="add-line-btn"
                          onClick={() =>
                            updateNode(node.id, {
                              dialogue: [
                                ...node.dialogue,
                                {
                                  id: uid('line'),
                                  speakerId: 'narrator',
                                  text: '',
                                  emotionPreset: 'calm',
                                  emotionWeights: { calm: 0.7, happy: 0, angry: 0, sad: 0, afraid: 0, surprised: 0, melancholic: 0, disgusted: 0 },
                                },
                              ],
                            })
                          }
                        >
                          + 添加台词
                        </button>
                      </div>

                      <footer className="scene-foot">
                        {node.type === 'ending' ? (
                          <div className="ending-foot">
                            <span className="ending-pill" style={{ color: ENDING_TAG_META[node.endingTag || 'normal'].color }}>
                              {ENDING_TAG_META[node.endingTag || 'normal'].label}
                            </span>
                            <input
                              className="ending-summary-input"
                              value={node.summary || ''}
                              placeholder="结局复盘寄语…"
                              onChange={(e) => updateNode(node.id, { summary: e.target.value }, `node:${node.id}:summary`)}
                            />
                          </div>
                        ) : (
                          <div className="scene-branches">
                            {outs.map((edge) => (
                              <span key={edge.id} className={`scene-branch-pill kind-${edge.kind}`}>
                                {edge.label}
                                {edge.condition && <code>{edge.condition}</code>}
                                <em>→ {project.nodes.find((n) => n.id === edge.targetNodeId)?.title || '未绑定'}</em>
                              </span>
                            ))}
                            {node.type === 'investigation' && (
                              <span className="scene-branch-pill kind-investigation-next">
                                现场物证 {node.hotspots.length} 处 · 必查 {node.hotspots.filter((h) => h.requiredToProceed).length} 处
                              </span>
                            )}
                            {outs.length === 0 && <span className="muted small">尚无后续走向</span>}
                          </div>
                        )}
                      </footer>
                    </article>
                  );
                })}
              {!isCollapsed && nodes.length === 0 && (
                <div className="script-empty-chapter">
                  这一幕还没有场次。
                  <Button size="sm" variant="outline" icon="plus" onClick={() => addSceneToChapter(chapter.id)}>
                    新增第一场
                  </Button>
                </div>
              )}
            </section>
          );
        })}
        <div className="script-end">— 全剧终 —</div>
      </div>
    </div>
  );
}
