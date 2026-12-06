import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AspectRatio, StoryProject } from '../types';
import { ASPECT_OPTIONS, EXAMPLE_IDEAS, GENRE_PRESETS } from '../constants';
import { DEFAULT_MODELS, TEMPLATE_OPTIONS, createProject } from '../lib/projectFactory';
import { buildProjectFromScript, generateProjectFromIdea } from '../lib/aiGenerator';
import { composeProject } from '../lib/adaptation/composeProject';
import { fetchLlmStatus, type LlmStatus } from '../lib/llmClient';
import type { StoryJobInput } from '../lib/storyJobClient';
import { CURRENT_STORY_WORKFLOW, storyTasks, type StoryTaskGroup } from '../../shared/storyTasks.mjs';
import { useStoryJob } from './useStoryJob';
import { createDraftFromText } from '../lib/adaptation/buildPlan';
import { enhancePlanWithLlm } from '../lib/adaptation/llmEnhance';
import { generatePosterDataUrl, compressImageFile, readAsDataUrl } from '../lib/media';
import { loadProject, saveProject, readSettings, writeSettings } from '../lib/storage';
import { useStudio } from '../state/studioContext';
import { navigate } from '../app';
import { Badge, Button, Field, Icon, Modal } from './ui/ui';
import { ModelSelect } from './modelMarketplace';

function saveAndOpen(project: StoryProject, toast: (m: string, t?: 'info' | 'success' | 'warning' | 'error') => void) {
  const ok = saveProject(project);
  if (!ok) {
    toast('工程保存失败：本地存储空间不足', 'error');
    return;
  }
  navigate(`/interactive-drama/${project.id}`);
}

/* ------------------------------------------------------------------ */
/* 从模板创建                                                          */
/* ------------------------------------------------------------------ */

export function CreateProjectModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useStudio();
  const [templateId, setTemplateId] = useState('mist-47');
  const [aspect, setAspect] = useState<AspectRatio>('16:9');
  const [budget, setBudget] = useState('50');
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);

  const previews = useMemo(
    () =>
      Object.fromEntries(
        TEMPLATE_OPTIONS.map((t) => [t.id, generatePosterDataUrl(t.name, t.genre, `preview-${t.id}`, 'card')]),
      ),
    [],
  );

  const selected = TEMPLATE_OPTIONS.find((t) => t.id === templateId)!;

  useEffect(() => {
    if (!open) return;
    setAspect(selected.aspect);
    setTitle('');
  }, [templateId, open, selected.aspect]);

  const create = () => {
    setCreating(true);
    window.setTimeout(() => {
      const project = createProject({
        templateId,
        aspect,
        budgetCap: Number(budget) || 0,
        title: title.trim() || undefined,
      });
      saveAndOpen(project, toast);
      setCreating(false);
      onClose();
    }, 260);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="lg"
      title="从官方演示模板或空白创建互动剧"
      subtitle="内置 3 套开箱即玩的官方样片与 1 个干净的最小闭环骨架，选定后可直接进入导演工作台。"
      footer={
        <>
          <div className="spacer" />
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" icon="plus" onClick={create} loading={creating}>
            + 创建并进入导演工作台
          </Button>
        </>
      }
    >
      <div className="template-grid">
        {TEMPLATE_OPTIONS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`template-card${t.id === templateId ? ' is-active' : ''}`}
            onClick={() => setTemplateId(t.id)}
          >
            <div className="template-cover">
              <img src={previews[t.id]} alt={t.name} />
              <Badge tone={t.aspect === '9:16' ? 'cyan' : 'amber'}>{t.aspect}</Badge>
              {t.id === 'mist-47' && <Badge tone="violet">全功能旗舰</Badge>}
            </div>
            <div className="template-body">
              <div className="template-title">{t.name}</div>
              <div className="template-desc">{t.description}</div>
              <div className="template-meta">
                <span>{t.chapterCount} 幕</span>
                <span>{t.nodeCount} 节点</span>
                <span>{t.endingCount} 结局</span>
              </div>
              <div className="template-tags">
                {t.tags.map((tag) => (
                  <span key={tag} className="cap-tag">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="create-config">
        <Field label="剧集名称" hint="留空则使用模板原名">
          <input className="input" value={title} placeholder={selected.name} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
        </Field>
        <Field label="画幅制式">
          <select className="select" value={aspect} onChange={(e) => setAspect(e.target.value as AspectRatio)}>
            {ASPECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="单剧预算上限（¥ 元，留空不限）" hint="入队预估 + 在途冻结 + 历史实耗三重硬门禁">
          <input className="input" type="number" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="留空不限" />
        </Field>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 一句话裂变                                                          */
/* ------------------------------------------------------------------ */

const STORY_GROUPS: Array<{ id: StoryTaskGroup; label: string }> = [
  { id: 'outline', label: '规划与设定' },
  { id: 'acts', label: '分幕分镜' },
  { id: 'interaction', label: '抉择与结局' },
];

export function IdeaModal({ open, onClose, onProjectOpen = onClose }: {
  open: boolean;
  onClose: () => void;
  onProjectOpen?: () => void;
}) {
  const { toast } = useStudio();
  const [idea, setIdea] = useState(EXAMPLE_IDEAS[0]);
  const [aspect, setAspect] = useState<AspectRatio>('9:16');
  const [acts, setActs] = useState(3);
  const [endings, setEndings] = useState(3);
  const [genre, setGenre] = useState(GENRE_PRESETS[0]);
  const [chatModel, setChatModel] = useState<string | undefined>(undefined);
  const [images, setImages] = useState<string[]>([]);
  const [docText, setDocText] = useState('');
  const [docName, setDocName] = useState('');
  const { run, job, connection, resuming, start, clear, resume } = useStoryJob(open);
  const [gateway, setGateway] = useState<LlmStatus | null>(null);
  const [now, setNow] = useState(Date.now);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const progress = job?.progress;
  const failed = job?.status === 'failed';
  const complete = job?.status === 'completed';
  const active = Boolean(run && !failed && !complete && !connection?.terminal);

  useEffect(() => {
    if (!open) return;
    let visible = true;
    void fetchLlmStatus().then((data) => { if (visible) setGateway(data); });
    return () => { visible = false; };
  }, [open]);

  useEffect(() => {
    if (!open || !active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, active]);

  const onUpload = async (files: FileList | null) => {
    if (!files) return;
    const next: string[] = [];
    for (const file of Array.from(files)) {
      if (file.type.startsWith('image/')) {
        const res = await compressImageFile(file, 720);
        next.push(res.dataUrl);
      } else if (/\.(txt|md|markdown)$/i.test(file.name)) {
        const text = await file.text();
        setDocText(text.slice(0, 1500));
        setDocName(file.name);
      }
    }
    if (next.length) setImages((prev) => [...prev, ...next].slice(0, 4));
  };

  const attachImages = (project: StoryProject, references: string[]) => {
    references.forEach((img, idx) => {
      const character = project.characters[idx];
      if (character) {
        character.avatarUrl = img;
        character.referenceImageUrls = [img, ...character.referenceImageUrls.filter((u) => u !== img)].slice(0, 4);
      }
    });
  };

  const currentInput: StoryJobInput = {
    idea, aspect, actCount: acts, endingCount: endings, genre, extraContext: docText || undefined, model: chatModel,
  };

  const create = () => {
    if (!idea.trim()) {
      toast('请输入故事创意梗概', 'warning');
      return;
    }
    start(currentInput, docName, images);
  };

  const edit = () => {
    if (run) {
      setIdea(run.input.idea);
      setAspect(run.input.aspect);
      setActs(run.input.actCount);
      setEndings(run.input.endingCount);
      setGenre(run.input.genre);
      setChatModel(run.input.model);
      setDocText(run.input.extraContext || '');
      setDocName(run.docName);
      setImages(run.images);
    }
    clear();
  };

  const openAiProject = () => {
    if (!run || !job?.result) return;
    try {
      if (!loadProject(run.id)) {
        const project = composeProject(job.result.plan);
        project.id = run.id;
        project.defaults.chatModel = job.result.requestedModel;
        project.generationSource = 'llm';
        project.generationModel = job.result.model;
        attachImages(project, run.images);
        if (!saveProject(project)) {
          toast('工程保存失败，请检查浏览器存储空间后重试', 'error');
          return;
        }
      }
      clear();
      onProjectOpen();
      navigate(`/interactive-drama/${run.id}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '工程组装失败', 'error');
    }
  };

  const openLocalProject = () => {
    const input = run?.input || currentInput;
    if (!input.idea.trim()) {
      toast('请输入故事创意梗概', 'warning');
      return;
    }
    const localIdea = input.extraContext ? `${input.idea}\n【附加参考设定】${input.extraContext}` : input.idea;
    const project = generateProjectFromIdea({ ...input, idea: localIdea });
    project.defaults.chatModel = input.model || gateway?.model || DEFAULT_MODELS.chatModel;
    project.generationSource = 'local';
    attachImages(project, run?.images || images);
    if (!saveProject(project)) {
      toast('工程保存失败，请检查浏览器存储空间后重试', 'error');
      return;
    }
    onProjectOpen();
    navigate(`/interactive-drama/${project.id}`);
  };

  const models = [...new Set([...(gateway?.allowedModels || []), gateway?.model, chatModel].filter(Boolean))] as string[];
  const tasks = job?.tasks ?? storyTasks(run?.input ?? currentInput, job ? 1 : CURRENT_STORY_WORKFLOW);
  const finished = job?.stage ?? 0;
  const currentTask = tasks[finished];
  const rateWait = progress?.throttledUntil;
  const elapsed = progress ? Math.max(0, Math.round(((active ? now : progress.lastOutputAt || progress.startedAt) - progress.startedAt) / 1000)) : 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="md"
      title={<span className="row"><Icon name="spark" size={18} /> AI 一句话裂变新互动剧</span>}
      subtitle="先规划全剧，再分开编写每一幕、每处抉择和每个结局。提交后可关闭窗口，后台会继续生成。"
      bodyClassName="idea-modal-body"
      footer={
        <>
          {(!run || failed || connection?.terminal) && <Button variant="ghost" onClick={openLocalProject}>使用本地模板</Button>}
          <div className="spacer" />
          <Button onClick={onClose}>{active && job ? '后台继续' : '关闭'}</Button>
          {run && !active && !complete && <Button onClick={edit} disabled={resuming}>编辑创意</Button>}
          {!run && <Button variant="primary" icon="spark" onClick={create}>生成完整可玩剧本拓扑</Button>}
          {failed && <Button variant="primary" onClick={() => void resume()} loading={resuming}>重试当前任务</Button>}
          {complete && <Button variant="primary" onClick={openAiProject}>打开可玩工程</Button>}
        </>
      }
    >
      {!run && <>
      <div className="idea-examples">
        {EXAMPLE_IDEAS.map((ex, i) => (
          <button
            key={ex}
            type="button"
            className={`idea-chip${idea === ex ? ' is-active' : ''}`}
            onClick={() => {
              setIdea(ex);
              if (i === 2) setAspect('9:16');
            }}
          >
            {`示例 ${i + 1}`}
          </button>
        ))}
        <button
          type="button"
          className="idea-chip"
          onClick={() => {
            const pool = EXAMPLE_IDEAS.filter((item) => item !== idea);
            const next = pool[Math.floor(Math.random() * pool.length)] || EXAMPLE_IDEAS[0];
            setIdea(next);
            setGenre(GENRE_PRESETS[Math.floor(Math.random() * GENRE_PRESETS.length)]);
          }}
        >
          随机换一个
        </button>
      </div>
      <textarea
        className="textarea idea-textarea"
        rows={4}
        maxLength={2000}
        value={idea}
        onChange={(e) => setIdea(e.target.value)}
        placeholder="例如：午夜末班高铁驶入无信号隧道，列车长神秘失踪……"
      />
      <div className="idea-layout">
        <div className="col" style={{ gap: 12 }}>
          <div className="row wrap">
            <Field label="画幅比例">
              <select className="select" value={aspect} onChange={(e) => setAspect(e.target.value as AspectRatio)}>
                <option value="16:9">16:9 横屏影游</option>
                <option value="9:16">9:16 竖屏短剧</option>
                <option value="1:1">1:1 方形漫剧</option>
              </select>
            </Field>
            <Field label="章节幕数">
              <select className="select" value={acts} onChange={(e) => setActs(Number(e.target.value))}>
                {[2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} 幕
                  </option>
                ))}
              </select>
            </Field>
            <Field label="结局数量">
              <select className="select" value={endings} onChange={(e) => setEndings(Number(e.target.value))}>
                {[2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} 个结局
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="题材风格">
            <input className="input" value={genre} onChange={(e) => setGenre(e.target.value)} />
          </Field>
          <Field label="AI 编剧策划模型" hint={gateway?.baseHost}>
            <select className="select" value={chatModel || ''} onChange={(e) => setChatModel(e.target.value || undefined)}>
              <option value="">{gateway?.model ? `网关默认 · ${gateway.model}` : '使用网关默认模型'}</option>
              {models.map((model) => <option key={model} value={model}>{model}</option>)}
            </select>
          </Field>
        </div>
        <div className="col" style={{ gap: 8 }}>
          <div className="section-label">参考素材（可选）</div>
          <button type="button" className="upload-drop" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={18} />
            <span>上传人物立绘参考图 / 世界观 .txt/.md</span>
            <span className="muted small">最多挂载前 4 张人物参考图</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.txt,.md,.markdown"
            multiple
            hidden
            onChange={(e) => void onUpload(e.target.files)}
          />
          {images.length > 0 && (
            <div className="ref-thumbs">
              {images.map((img, i) => (
                <div key={i} className="ref-thumb">
                  <img src={img} alt={`参考 ${i + 1}`} />
                  <button type="button" onClick={() => setImages((prev) => prev.filter((_, idx) => idx !== i))}>
                    <Icon name="close" size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {docName && <div className="doc-chip"><Icon name="file" size={12} />{docName} · 已读取 {docText.length} 字</div>}
        </div>
      </div>
        <div className="idea-task-estimate">本次预计分为 {tasks.length} 个短任务，按剧情顺序提交给模型。</div>
        {gateway?.offline && <p className="small muted">暂未连接后端。请确认已启动包含剧本任务的新版本服务。</p>}
        {gateway && !gateway.offline && !gateway.configured && <p className="small muted">后端需要配置 LLM_API_KEY 才能调用模型。</p>}
      </>}
      {run && (
        <section className="idea-progress" aria-label="剧本生成进度">
          <div className="idea-run-brief">{run.input.idea}</div>
          <ol className="idea-stages">
            {STORY_GROUPS.map(({ id, label }) => {
              const group = tasks.filter((task) => task.group === id);
              const saved = tasks.slice(0, finished).filter((task) => task.group === id).length;
              const current = currentTask?.group === id;
              return (
                <li key={id} className={saved === group.length ? 'is-done' : current ? 'is-current' : ''} aria-current={current ? 'step' : undefined}>
                  <span>{label}</span><small>{saved}/{group.length} 已保存</small>
                </li>
              );
            })}
          </ol>
          <div className="idea-task-progress">
            <strong>{complete ? `${tasks.length} 个任务全部完成`
              : `任务 ${Math.min(finished + 1, tasks.length)} / ${tasks.length} · ${currentTask?.label || '结构校验'}`}</strong>
            {currentTask?.detail && <span className="muted">{currentTask.detail}</span>}
          </div>
          <div className="idea-job-state" role="status">
            {complete ? '剧情与互动结构已通过校验' : failed ? '已完成的任务已保存，重试会从当前任务开始。'
              : rateWait ? `正在等调用额度 · 约 ${Math.max(0, Math.ceil((rateWait - now) / 1000))} 秒`
              : job?.status === 'queued' ? '任务已提交，正在排队。'
              : progress?.contentChars ? '已收到模型正文'
              : progress?.reasoningChars ? '已收到模型思考，等待正文'
              : progress?.responseAt != null ? '模型网关已响应，等待模型输出'
              : job?.status === 'running' ? '正在等待模型网关响应' : '正在确认后台任务…'}
            {active && progress && !rateWait ? ` · 已等待 ${elapsed} 秒` : ''}
          </div>
          {connection && <p className="idea-job-error" role="alert">{connection.message}{!connection.terminal && '，正在重新连接。'}</p>}
          {job?.error && (
            <p className="idea-job-error" role="alert">{job.error.message} <code>{job.error.code}</code></p>
          )}
          {progress?.preview && !complete && (
            <div className="idea-stream">
              <div className="row wrap">
                <span>当前任务正文 · 最近片段</span>
                <span className="spacer" />
                <span className="muted">{progress.contentChars} 字符
                  {progress.firstOutputAt != null ? ` · 首段 ${((progress.firstOutputAt - progress.startedAt) / 1000).toFixed(1)} 秒` : ''}
                </span>
              </div>
              <pre>{progress.preview}</pre>
            </div>
          )}
          <details className="idea-task-list">
            <summary>任务清单 <span>{finished}/{tasks.length} 已保存</span></summary>
            <ol>
              {tasks.map((task, index) => (
                <li key={task.id} className={index === finished ? 'is-current' : ''} aria-current={index === finished ? 'step' : undefined}>
                  <span>{task.label}{task.detail && ` · ${task.detail}`}</span>
                  <small>{index < finished ? '已保存' : index > finished ? '待处理' : failed ? '已暂停' : '当前任务'}</small>
                </li>
              ))}
            </ol>
          </details>
          {job?.result && <p className="idea-job-result"><strong>{job.result.plan.title}</strong> · {job.result.plan.logline}</p>}
        </section>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 长剧本拆解                                                          */
/* ------------------------------------------------------------------ */

export function ScriptImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useStudio();
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [aspect, setAspect] = useState<AspectRatio>('16:9');
  const [endings, setEndings] = useState(3);
  const [model, setModel] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const [fileName, setFileName] = useState('');

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    const content = await file.text();
    setText(content.slice(0, 22000));
    setFileName(file.name);
    if (!title) setName(file.name.replace(/\.(txt|md|markdown)$/i, ''));
  };

  const run = async () => {
    if (!text.trim()) {
      toast('请粘贴或上传剧本正文', 'warning');
      return;
    }
    if (running) return;
    setRunning(true);
    const selected = model || DEFAULT_MODELS.chatModel;
    try {
      const plan = createDraftFromText(text, fileName || '剧本.txt', {
        title: title.trim() || name.trim() || undefined,
        aspect,
        endingCount: Math.min(3, Math.max(2, endings)) as 2 | 3,
      });
      const enhanced = await enhancePlanWithLlm(plan, { model });
      const project = composeProject(enhanced.plan);
      project.defaults.chatModel = enhanced.model;
      project.generationSource = 'llm';
      project.generationModel = enhanced.model;
      saveAndOpen(project, toast);
      const tokens = enhanced.usage?.total_tokens ? ` · ${enhanced.usage.total_tokens} tokens` : '';
      toast(`LLM 拆解完成，已增强 ${enhanced.applied} 处（${enhanced.model}${tokens}）`, 'success');
    } catch (err) {
      const { project } = buildProjectFromScript({
        text,
        title: title.trim() || name.trim() || undefined,
        aspect,
        endingCount: endings,
      });
      project.defaults.chatModel = selected;
      project.generationSource = 'local';
      saveAndOpen(project, toast);
      const message = err instanceof Error ? err.message : String(err);
      toast(`⚠ 已回退本地模板（非 AI 原创）：${message.slice(0, 80)}`, 'error');
    } finally {
      setRunning(false);
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !running && onClose()}
      width="lg"
      title="导入长剧本（.txt / .md）"
      subtitle="解析场次标题、说话人与台词，生成可编辑的互动剧初稿；剧情压缩、分支与资产提示词需在改编工作台逐层确认。"
      footer={
        <>
          <div className="spacer" />
          <Button onClick={onClose} disabled={running}>
            取消
          </Button>
          <Button variant="primary" icon="wand" onClick={run} loading={running}>
            拆解生成互动剧工程
          </Button>
        </>
      }
    >
      <div className="script-import-head">
        <label className="btn btn-outline btn-md" style={{ cursor: 'pointer' }}>
          <Icon name="file" size={14} /> 选择文本文件
          <input
            type="file"
            accept=".txt,.md,.markdown"
            hidden
            onChange={(e) => void loadFile(e.target.files?.[0])}
          />
        </label>
        <span className="muted small">{fileName || '支持 .txt / .md / .markdown，单次最高解析 22,000 字'}</span>
        <div className="spacer" />
        <span className="mono small muted">{text.length} 字</span>
      </div>
      <textarea
        className="textarea script-textarea"
        rows={11}
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 22000))}
        placeholder={'# 暗巷底片\n\n第一场 雨夜\n林默：这个档案袋今天早上还没有。\n温以宁：你最好先看看，再决定要不要问。\n\n第二场 档案室\n……'}
      />
      <div className="create-config">
        <Field label="指定剧名（可选）" hint="留空自动提炼">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="留空则自动提炼" />
        </Field>
        <Field label="画幅比例">
          <select className="select" value={aspect} onChange={(e) => setAspect(e.target.value as AspectRatio)}>
            <option value="16:9">16:9 横屏影游</option>
            <option value="9:16">9:16 竖屏短剧</option>
          </select>
        </Field>
        <Field label="拆解结局数">
          <select className="select" value={endings} onChange={(e) => setEndings(Number(e.target.value))}>
            {[2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} 个结局（含隐藏真结局）
              </option>
            ))}
          </select>
        </Field>
        <Field label="AI 拆解模型" hint="真实调用 · 推荐 GPT-6.2 Sol">
          <ModelSelect modality="chat" value={model} defaultModelId="ak-gpt-6.2-sol" onChange={setModel} />
        </Field>
      </div>
      <div className="import-note">
        <Icon name="info" size={14} />
        先用本地解析器锁定 <code># 标题</code>、<code>第X幕/场/章</code>、<code>角色名：台词</code> 等结构，再调用所选模型补全人物动机、Beat 与结局；模型失败或结构校验不通过时自动回退本地解析结果。
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 本地钱包                                                            */
/* ------------------------------------------------------------------ */

export function WalletModal({ open, onClose, project }: { open: boolean; onClose: () => void; project?: StoryProject | null }) {
  const { toast } = useStudio();
  const [userName, setUserName] = useState(readSettings().userName);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="sm"
      title="账户与预算"
      subtitle="本地演示模式：不连接真实支付网关，所有生成任务在浏览器本地执行。"
      footer={
        <Button
          variant="primary"
          onClick={() => {
            writeSettings({ userName: userName.trim() || '本地导演' });
            toast('已保存账户作用域，试玩存档按账号隔离', 'success');
            onClose();
          }}
        >
          保存账户作用域
        </Button>
      }
    >
      <div className="wallet-panel">
        <div className="wallet-balance">
          <div className="section-label">可用余额</div>
          <div className="wallet-amount">¥ 0.00</div>
          <div className="muted small">未接入真实计费；接入网关后此处显示平台人民币钱包余额</div>
        </div>
        <Field label="本地导演账号名" hint="用于隔离试玩存档与结局图鉴">
          <input className="input" value={userName} onChange={(e) => setUserName(e.target.value)} />
        </Field>
        {project && (
          <div className="wallet-project">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted small">当前剧目累计消耗</span>
              <span className="mono">¥{project.spent.toFixed(2)}{project.budgetCap > 0 ? ` / ¥${project.budgetCap.toFixed(2)}` : ' / 不限预算'}</span>
            </div>
            <div className="budget-bar" style={{ marginTop: 8 }}>
              <span style={{ width: `${project.budgetCap > 0 ? Math.min(100, (project.spent / project.budgetCap) * 100) : 4}%` }} />
            </div>
          </div>
        )}
        <div className="wallet-tip">
          <Icon name="info" size={14} />
          本工具不会向你收取任何费用；外部真实渲染请在「模型接入」配置你自己的 API Key。
        </div>
      </div>
    </Modal>
  );
}
