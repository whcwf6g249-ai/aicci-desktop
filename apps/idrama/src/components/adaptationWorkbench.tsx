import React, { useEffect, useMemo, useRef, useState } from 'react';
import { navigate } from '../app';
import { useStudio } from '../state/studioContext';
import type { AdaptationPlan } from '../types/adaptation';
import { buildEndings, createDraftFromText, countUnconfirmed, mergeConfirmedPlan } from '../lib/adaptation/buildPlan';
import { composeProject } from '../lib/adaptation/composeProject';
import { auditPlan } from '../lib/adaptation/auditPlan';
import { enhancePlanWithLlm } from '../lib/adaptation/llmEnhance';
import { fetchLlmStatus, type LlmStatus } from '../lib/llmClient';
import { auditProject } from '../lib/quality';
import { deleteAdaptation, listAdaptations, loadAdaptation, saveAdaptation } from '../lib/adaptationStore';
import { lintStoryProject } from '../lib/linter';
import { saveProject } from '../lib/storage';
import { Badge, Button, Field, Icon } from './ui/ui';

const SAMPLE_SOURCE = `# 雨夜车站

第一章 末班车

外景 · 旧车站 - 夜

暴雨敲打铁皮雨棚。林晚站在候车厅中央，右手攥着一张泛黄照片。
林晚：十年了，他还会来吗？
值班员：最后一班车早停了，姑娘。

林晚忽然听见身后传来脚步声。
陌生男人：照片背面，是不是写着一个日期？

第二章 照片背面

内景 · 候车厅 - 夜

林晚没有回头，把照片攥得更紧。
林晚：你认识他？
陌生男人：我认识照片里的每一个人。
值班员：警察马上到，你们谁也别走。

林晚发现照片背面多了一行新写的字。
林晚：这不是我的字。

第三章 最后一盏灯

内景 · 候车厅 - 夜

灯灭了一盏。陌生男人后退半步，手按在门把上。
陌生男人：你可以现在问我，也可以等我走了再后悔。
林晚：那就现在问。`;

function emptyTitle(fileName: string): string {
  return fileName.replace(/\.(txt|md|markdown)$/i, '') || '未命名改编';
}

const ARCHETYPE_LABEL: Record<string, string> = {
  probe: '追问',
  empathy: '共情',
  trade: '交易',
  risk: '冒险',
};

export default function AdaptationWorkbench({ draftId }: { draftId: string }) {
  const { toast } = useStudio();
  const [plan, setPlan] = useState<AdaptationPlan | null>(() => (draftId === 'new' ? null : loadAdaptation(draftId)));
  const [text, setText] = useState(() => plan?.source.text || '');
  const [fileName, setFileName] = useState(() => plan?.source.fileName || '');
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [llmBusy, setLlmBusy] = useState(false);
  const [llmStatus, setLlmStatus] = useState<LlmStatus | null>(null);
  const [drafts, setDrafts] = useState(() => listAdaptations().slice(0, 8));
  const fileRef = useRef<HTMLInputElement | null>(null);
  const renameOrigins = useRef<Record<string, string>>({});
  const step = plan?.step || 1;

  useEffect(() => {
    if (draftId !== 'new' && !plan) {
      // 允许页面刷新后仍能恢复到新建页
      const restored = loadAdaptation(draftId);
      if (restored) {
        setPlan(restored);
        setText(restored.source.text);
        setFileName(restored.source.fileName);
      }
    }
  }, [draftId, plan]);

  const update = (fn: (draft: AdaptationPlan) => void) => {
    setPlan((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      fn(next);
      next.revision = prev.revision + 1;
      next.updatedAt = Date.now();
      const ok = saveAdaptation(next);
      if (!ok) toast('草稿保存失败：浏览器存储空间不足', 'error');
      return next;
    });
  };

  const parse = () => {
    if (text.trim().length < 20) {
      toast('原文至少需要 20 个字符', 'warning');
      return;
    }
    setBusy(true);
    try {
      const next = createDraftFromText(text, fileName || '粘贴原文.txt', {
        title: plan?.title || emptyTitle(fileName || '未命名改编'),
        aspect: plan?.aspect || '9:16',
        endingCount: plan?.endingCount || 3,
      });
      const merged = plan ? mergeConfirmedPlan(plan, next) : next;
      merged.step = 1;
      saveAdaptation(merged);
      setPlan(merged);
      setApproved(false);
      if (!plan) navigate(`/adaptation/${merged.id}`);
      toast(`已解析 ${merged.chapters.length} 章 / ${merged.beats.length} 个节拍 / ${merged.characters.length} 个角色`, 'success');
    } catch (err) {
      toast(`解析失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast('文件超过 2MB，建议先拆分章节', 'warning');
      return;
    }
    const content = await file.text();
    setText(content);
    setFileName(file.name);
    if (!plan) toast('已载入原文，点击「解析原文」继续', 'info');
  };

  const enhanceWithLlm = async () => {
    if (!plan || llmBusy) return;
    setLlmBusy(true);
    try {
      const result = await enhancePlanWithLlm(plan);
      saveAdaptation(result.plan);
      setPlan(result.plan);
      setApproved(false);
      const tokens = result.usage?.total_tokens ? ` · ${result.usage.total_tokens} tokens` : '';
      toast(`LLM 已增强 ${result.applied} 处（${result.model}${tokens}）`, 'success');
    } catch (err) {
      toast(`LLM 增强失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setLlmBusy(false);
    }
  };

  const generate = () => {
    if (!plan) return;
    if (!approved) {
      toast('请先确认故事圣经与分支规划', 'warning');
      return;
    }
    if (!plan.characters.length) {
      toast('至少保留 1 个角色，或在故事圣经中添加', 'warning');
      return;
    }
    const blocking = auditPlan(plan).filter((issue) => issue.level === 'error');
    if (blocking.length) {
      toast(`结构审查未通过：${blocking[0].message}`, 'error');
      return;
    }
    setBusy(true);
    try {
      const project = composeProject(plan);
      const lint = lintStoryProject(project);
      if (lint.errorCount > 0) {
        const first = lint.issues.find((i) => i.level === 'error');
        toast(`生成被阻断：${first?.message || '拓扑存在错误'}`, 'error');
        return;
      }
      const quality = auditProject(project, lint);
      if (quality.stats.errors > 0) {
        const first = quality.issues.find((i) => i.level === 'error');
        toast(`质检未通过：${first?.message || '存在阻断问题'}`, 'error');
        return;
      }
      if (!saveProject(project)) {
        toast('工程保存失败：浏览器存储空间不足，请先导出备份', 'error');
        return;
      }
      const next = { ...plan, generatedProjectId: project.id, updatedAt: Date.now(), revision: plan.revision + 1 };
      saveAdaptation(next);
      setPlan(next);
      toast(`已生成 ${project.nodes.length} 个节点 / ${lint.totalEndings} 个结局`, 'success');
      navigate(`/interactive-drama/${project.id}`);
    } catch (err) {
      toast(`生成失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const goStep = (target: 1 | 2 | 3) => {
    if (!plan) return;
    if (target > 1 && !plan.chapters.length) {
      toast('请先解析原文', 'warning');
      return;
    }
    update((draft) => {
      draft.step = target;
    });
  };

  const stats = useMemo(() => {
    if (!plan) return null;
    return {
      chars: plan.characters.length,
      locations: plan.locations.length,
      beats: plan.beats.length,
      decisions: plan.decisions.length,
      endings: plan.endings.length,
      charsUsed: plan.beats.reduce((n, b) => n + b.characterIds.length, 0),
    };
  }, [plan]);
  const unconfirmed = useMemo(() => (plan ? countUnconfirmed(plan) : 0), [plan]);
  const planIssues = useMemo(() => (plan ? auditPlan(plan) : []), [plan]);
  const blockingIssues = useMemo(() => planIssues.filter((issue) => issue.level === 'error'), [planIssues]);

  const removeDraft = (id: string) => {
    deleteAdaptation(id);
    setDrafts(listAdaptations().slice(0, 8));
  };

  useEffect(() => {
    let alive = true;
    void fetchLlmStatus().then((status) => {
      if (alive) setLlmStatus(status);
    });
    return () => { alive = false; };
  }, []);

  if (!plan) {
    return (
      <div className="adaptation-screen">
        <header className="adaptation-topbar">
          <Button variant="ghost" icon="chevronLeft" onClick={() => navigate('/interactive-drama')}>返回项目中心</Button>
          <div className="adaptation-title">
            改编工作台 <Badge tone="amber">新建</Badge>
            <Badge tone={llmStatus?.offline ? 'rose' : llmStatus?.configured ? 'green' : 'amber'}>
              {llmStatus === null
                ? 'LLM 检测中'
                : llmStatus.offline
                  ? '后端未启动'
                  : llmStatus.configured
                    ? `LLM ${llmStatus.model}`
                    : 'LLM 未配置'}
            </Badge>
          </div>
          <div className="spacer" />
        </header>
        <div className="adaptation-body">
          <div className="adaptation-import">
          <div className="adaptation-import-head">
            <Badge tone="violet">Step 1 / 3</Badge>
            <h1>把小说或剧本，拆成可拍的互动剧</h1>
            <p>先解析原文，再确认人物、地点与 Beat，最后生成可编辑工程。所有结构化结果都可以人工修改。</p>
          </div>
          <div className="adaptation-drop" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={22} />
            <b>{fileName || '点击上传 .txt / .md，或直接粘贴原文'}</b>
            <span>建议单次不超过 2MB；长篇请按章节拆分</span>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            hidden
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
          <textarea
            className="textarea adaptation-source-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="粘贴小说章节、故事大纲或影视分场本……"
          />
          <div className="adaptation-import-actions">
            <Button variant="ghost" icon="sparkles" onClick={() => { setText(SAMPLE_SOURCE); setFileName('雨夜车站.md'); }}>
              填入示例
            </Button>
            <div className="spacer" />
            <span className="muted small">{text.length.toLocaleString()} 字符</span>
            <Button variant="primary" icon="arrowRight" loading={busy} onClick={parse}>解析原文</Button>
          </div>
        </div>
        {drafts.length > 0 && (
          <div className="adaptation-drafts">
            <div className="section-label">最近改编草稿</div>
            {drafts.map((d) => (
              <div key={d.id} className="adaptation-draft">
                <button type="button" className="adaptation-draft-main" onClick={() => navigate(`/adaptation/${d.id}`)}>
                  <b>{d.title}</b>
                  <span>
                    {['草稿', '原文解析', '故事圣经', '剧情分支'][d.step] || '草稿'} ·{' '}
                    {new Date(d.updatedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </button>
                {d.generatedProjectId && <Badge tone="green">已生成</Badge>}
                <button type="button" className="icon-btn" title="删除草稿" onClick={() => removeDraft(d.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    );
  }

  return (
    <div className="adaptation-screen">
      <header className="adaptation-topbar">
        <Button variant="ghost" icon="chevronLeft" onClick={() => navigate('/interactive-drama')}>项目中心</Button>
        <div className="adaptation-title">
          <input className="input input-sm adaptation-title-input" value={plan.title} onChange={(e) => update((d) => { d.title = e.target.value; })} />
          <Badge tone="amber">改编草稿</Badge>
        </div>
        <div className="adaptation-steps">
          {[{ n: 1, label: '原文解析' }, { n: 2, label: '故事圣经' }, { n: 3, label: '剧情与分支' }].map((s) => (
            <button key={s.n} type="button" className={`adaptation-step${step === s.n ? ' is-active' : ''}`} onClick={() => goStep(s.n as 1 | 2 | 3)}>
              <b>{s.n}</b>{s.label}
            </button>
          ))}
        </div>
        <div className="spacer" />
        <Badge tone={llmStatus?.offline ? 'rose' : llmStatus?.configured ? 'green' : 'amber'}>
          {llmStatus === null
            ? 'LLM 检测中'
            : llmStatus.offline
              ? '后端未启动'
              : llmStatus.configured
                ? `LLM ${llmStatus.model}`
                : 'LLM 未配置'}
        </Badge>
        <span className="adaptation-save-chip"><Icon name="check" size={11} /> 已保存 · r{plan.revision}</span>
      </header>

      <div className="adaptation-body">
        {step === 1 && (
          <div className="adaptation-grid">
            <section className="adaptation-panel">
              <div className="section-label">原文</div>
              <textarea
                className="textarea adaptation-source-input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => update((d) => { d.source.text = text; d.source.charCount = text.length; })}
              />
              <div className="row" style={{ marginTop: 8 }}>
                <span className="muted small">{text.length.toLocaleString()} 字符 · {fileName || '粘贴原文'}</span>
                <div className="spacer" />
                <Button variant="outline" icon="refresh" loading={busy} onClick={parse}>重新解析并覆盖规划</Button>
              </div>
            </section>
            <section className="adaptation-panel">
              <div className="section-label">解析结果</div>
              {stats && (
                <div className="adaptation-stat-grid">
                  {[
                    ['章节', plan.chapters.length],
                    ['场次', plan.chapters.reduce((n, c) => n + c.scenes.length, 0)],
                    ['角色', stats.chars],
                    ['地点', stats.locations],
                    ['Beat', stats.beats],
                    ['抉择点', stats.decisions],
                  ].map(([label, value]) => (
                    <div className="adaptation-stat" key={label}>
                      <b>{value}</b><span>{label}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="adaptation-source-list">
                {plan.chapters.map((ch) => (
                  <div key={ch.id} className="adaptation-source-chapter">
                    <b>{ch.title}</b>
                    <span>{ch.scenes.length} 场 · {ch.scenes.reduce((n, s) => n + s.lines.length, 0)} 行</span>
                  </div>
                ))}
              </div>
              <div className="adaptation-note">
                <Icon name="info" size={13} />
                当前为确定性解析：识别章节、场次、说话人、地点、道具与候选事实；剧情与分支需在下一步人工确认。
              </div>
              {(plan.diagnostics?.parseWarnings || []).map((warning) => (
                <div className="adaptation-note" key={warning}>
                  <Icon name="alert" size={13} />
                  {warning}
                </div>
              ))}
              <Button variant="primary" icon="arrowRight" onClick={() => goStep(2)}>确认解析，进入故事圣经</Button>
            </section>
          </div>
        )}

        {step === 2 && (
          <div className="adaptation-grid">
            <section className="adaptation-panel adaptation-panel-wide">
              <div className="section-label">故事圣经</div>
              <div className="adaptation-field-grid">
                <Field label="题材"><input className="input" value={plan.genre} onChange={(e) => update((d) => { d.genre = e.target.value; })} /></Field>
                <Field label="主题"><input className="input" value={plan.theme} onChange={(e) => update((d) => { d.theme = e.target.value; })} /></Field>
                <Field label="一句话梗概" className="span-2"><textarea className="textarea" rows={2} value={plan.logline} onChange={(e) => update((d) => { d.logline = e.target.value; })} /></Field>
                <Field label="画幅">
                  <select className="select" value={plan.aspect} onChange={(e) => update((d) => { d.aspect = e.target.value as AdaptationPlan['aspect']; })}>
                    <option value="9:16">9:16 竖屏</option>
                    <option value="16:9">16:9 横屏</option>
                  </select>
                </Field>
                <Field label="结局数">
                  <select className="select" value={plan.endingCount} onChange={(e) => {
                    const count = Number(e.target.value) as 2 | 3;
                    update((d) => {
                      d.endingCount = count;
                      d.endings = buildEndings(count, d.beats, d.decisions.length);
                    });
                  }}>
                    <option value={3}>3 个结局</option>
                    <option value={2}>2 个结局</option>
                  </select>
                </Field>
              </div>

              <div className="section-label" style={{ marginTop: 14 }}>角色卡 <Badge tone="neutral">{plan.characters.length}</Badge></div>
              <div className="adaptation-card-grid">
                {plan.characters.map((c, idx) => (
                  <div key={c.id} className="adaptation-card">
                    <div className="adaptation-card-head">
                      <input
                        className="input input-sm"
                        value={c.name}
                        onFocus={() => { renameOrigins.current[c.id] = c.name; }}
                        onChange={(e) => update((d) => { d.characters[idx].name = e.target.value; })}
                        onBlur={() => {
                          const origin = renameOrigins.current[c.id];
                          if (origin && origin !== c.name) {
                            update((d) => {
                              const target = d.characters[idx];
                              target.aliases = [...new Set([...(target.aliases || []), origin])];
                            });
                          }
                        }}
                      />
                      <Badge tone={c.confirmed ? 'green' : 'amber'}>{c.confirmed ? '已确认' : '待确认'}</Badge>
                      <button type="button" className="icon-btn" onClick={() => update((d) => { d.characters.splice(idx, 1); })} title="删除角色"><Icon name="trash" size={13} /></button>
                    </div>
                    <input className="input input-sm" value={c.role} onChange={(e) => update((d) => { d.characters[idx].role = e.target.value; })} placeholder="主角 / 配角" />
                    <textarea className="textarea" rows={2} value={c.persona} onChange={(e) => update((d) => { d.characters[idx].persona = e.target.value; })} placeholder="人物小传：欲望、秘密、关系" />
                    <textarea className="textarea" rows={2} value={c.want || ''} onChange={(e) => update((d) => { d.characters[idx].want = e.target.value; })} placeholder="欲望：他想要什么，愿意付出到什么程度" />
                    <textarea className="textarea" rows={2} value={c.secret || ''} onChange={(e) => update((d) => { d.characters[idx].secret = e.target.value; })} placeholder="秘密/谎言：不能直说的信息" />
                    <textarea className="textarea" rows={3} value={c.visualAnchor} onChange={(e) => update((d) => { d.characters[idx].visualAnchor = e.target.value; })} placeholder="外貌锚点：年龄、脸型、发型、常服，禁止临时道具" />
                    <label className="check-line">
                      <input type="checkbox" checked={c.confirmed} onChange={(e) => update((d) => { d.characters[idx].confirmed = e.target.checked; })} />
                      人工确认外貌与身份
                    </label>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="outline" icon="plus" onClick={() => update((d) => {
                d.characters.push({ id: `char_${Date.now()}`, name: '新角色', role: '配角', persona: '', visualAnchor: '', voiceHint: '', sourceRefs: [], confidence: 0.3, confirmed: false });
              })}>添加角色</Button>

              <div className="section-label" style={{ marginTop: 14 }}>场景锚点 <Badge tone="neutral">{plan.locations.length}</Badge></div>
              <div className="adaptation-card-grid">
                {plan.locations.map((loc, idx) => (
                  <div key={loc.id} className="adaptation-card">
                    <div className="adaptation-card-head">
                      <input className="input input-sm" value={loc.name} onChange={(e) => update((d) => { d.locations[idx].name = e.target.value; })} />
                      <Badge tone={loc.confirmed ? 'green' : 'amber'}>{loc.confirmed ? '已确认' : '待确认'}</Badge>
                    </div>
                    <textarea className="textarea" rows={3} value={loc.environmentPrompt} onChange={(e) => update((d) => { d.locations[idx].environmentPrompt = e.target.value; })} placeholder="无人纯空间：时间、天气、主光、材质、纵深" />
                    <label className="check-line">
                      <input type="checkbox" checked={loc.confirmed} onChange={(e) => update((d) => { d.locations[idx].confirmed = e.target.checked; })} />
                      人工确认空间锚点
                    </label>
                  </div>
                ))}
              </div>
              <Button size="sm" variant="outline" icon="plus" onClick={() => update((d) => {
                d.locations.push({ id: `loc_${Date.now()}`, name: '新场景', environmentPrompt: '', sourceRefs: [], confidence: 0.3, confirmed: false });
              })}>添加场景</Button>

              {plan.props.length > 0 && (
                <>
                  <div className="section-label" style={{ marginTop: 14 }}>关键道具</div>
                  <div className="adaptation-chip-list">
                    {plan.props.map((p, idx) => (
                      <button key={p.id} type="button" className={`adaptation-chip${p.confirmed ? ' is-confirmed' : ''}`} onClick={() => update((d) => { d.props[idx].confirmed = !d.props[idx].confirmed; })} title={p.description}>
                        {p.name}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {plan.facts.length > 0 && (
                <>
                  <div className="section-label" style={{ marginTop: 14 }}>事实账本 <span className="muted small">点击切换确认</span></div>
                  <div className="adaptation-fact-list">
                    {plan.facts.map((f, idx) => (
                      <button key={f.id} type="button" className={`adaptation-fact${f.confirmed ? ' is-confirmed' : ''}`} onClick={() => update((d) => { d.facts[idx].confirmed = !d.facts[idx].confirmed; })}>
                        <span>{f.text}</span><em>{f.sourceRef}</em>
                      </button>
                    ))}
                  </div>
                </>
              )}

              <div className="adaptation-actions">
                <Button variant="ghost" icon="chevronLeft" onClick={() => goStep(1)}>返回原文</Button>
                <div className="spacer" />
                <Button variant="primary" icon="arrowRight" onClick={() => goStep(3)}>确认故事圣经，规划剧情</Button>
              </div>
            </section>
          </div>
        )}

        {step === 3 && (
          <div className="adaptation-grid">
            <section className="adaptation-panel adaptation-panel-wide">
              <div className="section-label">Beat Sheet 与互动规划</div>
              <div className="adaptation-beat-list">
                {[1, 2, 3].map((act) => {
                  const beats = plan.beats.filter((b) => b.act === act);
                  if (!beats.length) return null;
                  return (
                    <div key={act} className="adaptation-act">
                      <div className="adaptation-act-head"><b>第 {act} 幕</b><span>{beats.length} 个节拍</span></div>
                      {beats.map((beat) => {
                        const idx = plan.beats.findIndex((b) => b.id === beat.id);
                        const decision = plan.decisions.find((d) => d.afterBeatId === beat.id);
                        return (
                          <div key={beat.id} className="adaptation-beat">
                            <div className="adaptation-beat-head">
                              <input className="input input-sm" value={beat.title} onChange={(e) => update((d) => { d.beats[idx].title = e.target.value; })} />
                              <Badge tone={beat.act === 1 ? 'cyan' : beat.act === 2 ? 'amber' : 'violet'}>Act {beat.act}</Badge>
                              {beat.mode === 'investigation' && <Badge tone="green">搜证</Badge>}
                              {decision && <Badge tone="rose">抉择点</Badge>}
                              <Badge tone={beat.confidence >= 0.6 ? 'green' : 'amber'}>置信 {Math.round(beat.confidence * 100)}%</Badge>
                            </div>
                            <textarea className="textarea" rows={2} value={beat.summary} onChange={(e) => update((d) => { d.beats[idx].summary = e.target.value; })} />
                            <div className="adaptation-beat-meta">
                              <span>目标：{beat.goal || '待确认'}</span>
                              <span>障碍：{beat.obstacle || '待确认'}</span>
                              <span>动作：{beat.action || '待确认'}</span>
                              <span>转折：{beat.turn || '待确认'}</span>
                              <span>揭示：{beat.reveal || '待确认'}</span>
                              <span>代价：{beat.stakes || '待确认'}</span>
                              <span>钩子：{beat.hook || '待确认'}</span>
                            </div>
                            <div className="adaptation-beat-foot">
                              <span>{beat.sourceRef}</span>
                              <span>{beat.durationSec}s</span>
                              <span>{beat.characterIds.length} 角色</span>
                            </div>
                            {decision && (
                              <div className="adaptation-decision">
                                <input
                                  className="input input-sm adaptation-question-input"
                                  value={decision.question}
                                  onChange={(e) => update((d) => {
                                    const di = d.decisions.findIndex((x) => x.id === decision.id);
                                    if (di >= 0) d.decisions[di].question = e.target.value;
                                  })}
                                />
                                {decision.options.map((opt, oi) => {
                                  const di = plan.decisions.findIndex((d) => d.id === decision.id);
                                  return (
                                    <div key={opt.id} className="adaptation-option-wrap">
                                      <div className="adaptation-option">
                                        <input className="input input-sm" value={opt.label} onChange={(e) => update((d) => { d.decisions[di].options[oi].label = e.target.value; })} />
                                        <input className="input input-sm" value={opt.cost} onChange={(e) => update((d) => { d.decisions[di].options[oi].cost = e.target.value; })} placeholder="代价" />
                                        <span className="adaptation-effects">{ARCHETYPE_LABEL[opt.archetype]} · {opt.effects.map((eff) => `${eff.variable} ${eff.expression}`).join(' · ')}</span>
                                      </div>
                                      {opt.branch && (
                                        <span className="adaptation-branch-note">支线：{opt.branch.title} · {opt.branch.summary.slice(0, 60)}</span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              <div className="section-label" style={{ marginTop: 14 }}>结局规划</div>
              <div className="adaptation-card-grid">
                {plan.endings.map((ending, idx) => (
                  <div key={ending.id} className="adaptation-card">
                    <div className="adaptation-card-head">
                      <Badge tone={ending.tag === 'true' ? 'green' : ending.tag === 'good' ? 'cyan' : ending.tag === 'bad' ? 'rose' : 'amber'}>{ending.tag}</Badge>
                      <input className="input input-sm" value={ending.title} onChange={(e) => update((d) => { d.endings[idx].title = e.target.value; })} />
                    </div>
                    <textarea className="textarea" rows={2} value={ending.summary} onChange={(e) => update((d) => { d.endings[idx].summary = e.target.value; })} />
                    <span className="muted small">{ending.condition ? `解锁条件：${ending.condition}` : '默认兜底结局'}</span>
                  </div>
                ))}
              </div>

              <div className="adaptation-llm">
                <div className="adaptation-llm-main">
                  <div>
                    <b>LLM 文字增强</b>
                    <span>
                      {llmStatus?.offline
                        ? '后端未启动，运行 npm run server 后可用'
                        : llmStatus?.configured
                          ? `模型 ${llmStatus.model} · 仅文字模型 · 最低价档`
                          : '后端未配置 LLM_API_KEY'}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    icon="sparkles"
                    loading={llmBusy}
                    disabled={!plan || llmBusy || !llmStatus?.configured || Boolean(llmStatus?.offline)}
                    onClick={() => void enhanceWithLlm()}
                  >
                    增强故事圣经与 Beat
                  </Button>
                </div>
                <span className="muted small">只补全/锐化既有角色与 Beat，不新增剧情事实；返回 JSON 会校验，失败自动保留原稿。最低价模型单次约 30~90 秒。</span>
              </div>

              <div className="adaptation-audit">
                <div className="section-label">
                  生成前结构审查
                  <Badge tone={blockingIssues.length ? 'rose' : 'green'}>
                    {blockingIssues.length ? `${blockingIssues.length} 个阻断` : '通过'}
                  </Badge>
                </div>
                {planIssues.length === 0 ? (
                  <span className="muted small">未发现结构问题：抉择均有真实代价，结局有兜底。</span>
                ) : (
                  <div className="adaptation-audit-list">
                    {planIssues.slice(0, 8).map((issue, index) => (
                      <div key={`${issue.code}-${index}`} className={`adaptation-audit-item is-${issue.level}`}>
                        <b>{issue.level === 'error' ? '阻断' : issue.level === 'warning' ? '风险' : '建议'}</b>
                        <span>{issue.message}</span>
                        <em>{issue.suggestion}</em>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="adaptation-confirm">
                <label className="check-line">
                  <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
                  我已确认故事圣经、Beat 与分支规划，可以生成工程
                </label>
                {unconfirmed > 0 && (
                  <span className="muted small">仍有 {unconfirmed} 项待确认：勾选前请逐项核对角色、场景、道具与事实。</span>
                )}
                <span className="muted small">生成后仍可在导演台继续修改，不会锁定工程。</span>
              </div>

              <div className="adaptation-actions">
                <Button variant="ghost" icon="chevronLeft" onClick={() => goStep(2)}>返回故事圣经</Button>
                <div className="spacer" />
                <Button variant="primary" icon="sparkles" loading={busy} disabled={!approved || blockingIssues.length > 0} onClick={generate}>生成互动剧工程</Button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
