import React, { useState } from 'react';
import type { AiOutcome, Hotspot, StoryChoice, StoryNode, StoryProject, VariableEffect } from '../../types';
import { ENDING_TAG_META, NODE_TYPE_META } from '../../constants';
import { uid } from '../../lib/ids';
import { Button, Icon } from '../ui/ui';
import { ConditionBuilder, EffectsEditor } from './conditionBuilder';

function TargetSelect({
  value,
  nodes,
  excludeId,
  onChange,
}: {
  value?: string;
  nodes: StoryNode[];
  excludeId: string;
  onChange: (v: string) => void;
}) {
  return (
    <select className="select select-sm" value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">未绑定目标</option>
      {nodes
        .filter((n) => n.id !== excludeId)
        .map((n) => (
          <option key={n.id} value={n.id}>
            [{NODE_TYPE_META[n.type].short}] {n.title}
          </option>
        ))}
    </select>
  );
}

function ChoiceRow({
  choice,
  node,
  project,
  onChange,
  onRemove,
}: {
  choice: StoryChoice;
  node: StoryNode;
  project: StoryProject;
  onChange: (patch: Partial<StoryChoice>) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const hasLogic = Boolean(choice.condition?.trim()) || choice.effects.length > 0;
  return (
    <div className={`choice-row${choice.isDefaultOnTimeout ? ' is-default' : ''}`}>
      <div className="choice-main">
        <input
          className="input input-sm"
          value={choice.label}
          placeholder="选项按钮文案"
          onChange={(e) => onChange({ label: e.target.value })}
        />
        <TargetSelect
          value={choice.targetNodeId}
          nodes={project.nodes}
          excludeId={node.id}
          onChange={(v) => onChange({ targetNodeId: v })}
        />
        <label className="default-check" title="倒计时归零时自动触发">
          <input type="checkbox" checked={Boolean(choice.isDefaultOnTimeout)} onChange={(e) => onChange({ isDefaultOnTimeout: e.target.checked })} />
          默认
        </label>
        <button type="button" className={`logic-toggle${hasLogic ? ' is-on' : ''}`} onClick={() => setExpanded((v) => !v)}>
          {hasLogic ? `含条件 · ${choice.effects.length}变更` : '无条件'}
        </button>
        <button type="button" className="icon-btn" onClick={onRemove} title="删除选项">
          <Icon name="trash" size={13} />
        </button>
      </div>
      {expanded && (
        <div className="choice-logic">
          <ConditionBuilder
            value={choice.condition}
            variables={project.variables}
            onChange={(v) => onChange({ condition: v })}
            compact
          />
          <EffectsEditor
            effects={choice.effects}
            variables={project.variables}
            onChange={(effects) => onChange({ effects })}
          />
        </div>
      )}
    </div>
  );
}

export function BranchEditor({
  node,
  project,
  onChange,
  onCreateDownstream,
}: {
  node: StoryNode;
  project: StoryProject;
  onChange: (patch: Partial<StoryNode>) => void;
  onCreateDownstream: (sourceId: string, type: StoryNode['type']) => void;
}) {
  const [expandedOutcome, setExpandedOutcome] = useState<string | null>(null);

  const updateChoice = (id: string, patch: Partial<StoryChoice>) => {
    onChange({ choices: node.choices.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  };
  const removeChoice = (id: string) => {
    const next = node.choices.filter((c) => c.id !== id);
    if (next.length && !next.some((c) => c.isDefaultOnTimeout)) next[0].isDefaultOnTimeout = true;
    onChange({ choices: next });
  };
  const addChoice = () => {
    onChange({
      choices: [
        ...node.choices,
        {
          id: uid('choice'),
          label: '',
          targetNodeId: '',
          effects: [],
          isDefaultOnTimeout: node.choices.length === 0,
        },
      ],
    });
  };

  const updateInvChoice = (id: string, patch: Partial<StoryChoice>) => {
    onChange({ investigationChoices: node.investigationChoices.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  };
  const removeInvChoice = (id: string) => {
    onChange({ investigationChoices: node.investigationChoices.filter((c) => c.id !== id) });
  };
  const addInvChoice = () => {
    onChange({
      investigationChoices: [
        ...node.investigationChoices,
        { id: uid('choice'), label: '', targetNodeId: '', effects: [], isDefaultOnTimeout: true },
      ],
    });
  };

  const updateHotspot = (id: string, patch: Partial<Hotspot>) => {
    onChange({ hotspots: node.hotspots.map((h) => (h.id === id ? { ...h, ...patch } : h)) });
  };
  const removeHotspot = (id: string) => {
    onChange({ hotspots: node.hotspots.filter((h) => h.id !== id) });
  };
  const addHotspot = () => {
    onChange({
      hotspots: [
        ...node.hotspots,
        {
          id: uid('hs'),
          label: `关键物证 ${node.hotspots.length + 1}`,
          inspectText: '在这里写下玩家点击光点后弹出的放大搜证档案文案。',
          xPct: 50,
          yPct: 50,
          requiredToProceed: false,
          effects: [],
        },
      ],
    });
  };

  const updateOutcome = (id: string, patch: Partial<AiOutcome>) => {
    onChange({ outcomes: node.outcomes.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  };
  const removeOutcome = (id: string) => {
    onChange({ outcomes: node.outcomes.filter((o) => o.id !== id) });
  };
  const addOutcome = () => {
    onChange({
      outcomes: [
        ...node.outcomes,
        {
          id: uid('out'),
          label: `判定走向 ${node.outcomes.length + 1}`,
          rubric: '写出 AI 裁判判定触发准则（玩家话术命中的语义标准）。',
          targetNodeId: '',
          effects: [],
        },
      ],
    });
  };

  if (node.type === 'video_scene') {
    return (
      <div className="branch-editor">
        <div className="branch-head">
          <div>
            <div className="section-label">剧情抉择分支</div>
            <div className="muted small">选项将按顺序显示，支持条件锁与蝴蝶效应状态变更。</div>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <div className="timeout-field">
              <Icon name="clock" size={12} />
              <span>倒计时</span>
              <input
                className="input input-sm mono"
                type="number"
                min={0}
                max={60}
                value={node.timeoutSeconds}
                onChange={(e) => onChange({ timeoutSeconds: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })}
              />
              <span>秒</span>
            </div>
          </div>
        </div>
        <div className="choice-list">
          {node.choices.map((choice) => (
            <ChoiceRow
              key={choice.id}
              choice={choice}
              node={node}
              project={project}
              onChange={(patch) => updateChoice(choice.id, patch)}
              onRemove={() => removeChoice(choice.id)}
            />
          ))}
          {node.choices.length === 0 && <div className="branch-empty">当前场次还没有抉择选项，添加至少 1 个无条件兜底选项。</div>}
        </div>
        <div className="branch-actions">
          <Button size="sm" icon="plus" onClick={addChoice}>
            添加选项
          </Button>
          <Button size="sm" variant="outline" icon="branch" onClick={() => onCreateDownstream(node.id, 'video_scene')}>
            新建分支并顺延下一场
          </Button>
        </div>
      </div>
    );
  }

  if (node.type === 'investigation') {
    return (
      <div className="branch-editor">
        <div className="branch-head">
          <div>
            <div className="section-label">现场搜证热点与必查门禁</div>
            <div className="muted small">玩家必须点开全部「必查物证」后，才解锁推进到下一场。</div>
          </div>
          <Button size="sm" icon="plus" onClick={addHotspot}>
            新增物证光点
          </Button>
        </div>
        <div className="hotspot-list">
          {node.hotspots.map((hs, index) => (
            <div key={hs.id} className={`hotspot-row${hs.requiredToProceed ? ' is-required' : ''}`}>
              <div className="hotspot-row-head">
                <span className="hotspot-badge mono">EVIDENCE {String(index + 1).padStart(2, '0')}</span>
                <input className="input input-sm" value={hs.label} onChange={(e) => updateHotspot(hs.id, { label: e.target.value })} />
                <label className="default-check">
                  <input
                    type="checkbox"
                    checked={hs.requiredToProceed}
                    onChange={(e) => updateHotspot(hs.id, { requiredToProceed: e.target.checked })}
                  />
                  必查
                </label>
                <div className="hotspot-coords">
                  <label>X<input className="input input-sm mono" type="number" min={0} max={100} value={Math.round(hs.xPct)} onChange={(e) => updateHotspot(hs.id, { xPct: Number(e.target.value) })} /></label>
                  <label>Y<input className="input input-sm mono" type="number" min={0} max={100} value={Math.round(hs.yPct)} onChange={(e) => updateHotspot(hs.id, { yPct: Number(e.target.value) })} /></label>
                </div>
                <button type="button" className="icon-btn" onClick={() => removeHotspot(hs.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
              <textarea
                className="textarea"
                rows={2}
                value={hs.inspectText}
                onChange={(e) => updateHotspot(hs.id, { inspectText: e.target.value })}
                placeholder="点击光点后弹出的搜证档案文案…"
              />
              <EffectsEditor
                effects={hs.effects}
                variables={project.variables}
                onChange={(effects) => updateHotspot(hs.id, { effects })}
              />
            </div>
          ))}
          {node.hotspots.length === 0 && <div className="branch-empty">还没有物证光点，点击「新增物证光点」或在画面中直接放置。</div>}
        </div>
        <div className="branch-block">
          <div className="field">
            <span className="field-label">勘查完成后进入（单线解锁）</span>
            <TargetSelect value={node.nextNodeIdAfterInvestigation} nodes={project.nodes} excludeId={node.id} onChange={(v) => onChange({ nextNodeIdAfterInvestigation: v })} />
          </div>
          <div className="branch-subhead">
            <span className="section-label">勘查后多路抉择（可选）</span>
            <Button size="sm" icon="plus" onClick={addInvChoice}>
              添加抉择
            </Button>
          </div>
          {node.investigationChoices.map((choice) => (
            <ChoiceRow
              key={choice.id}
              choice={choice}
              node={node}
              project={project}
              onChange={(patch) => updateInvChoice(choice.id, patch)}
              onRemove={() => removeInvChoice(choice.id)}
            />
          ))}
        </div>
      </div>
    );
  }

  if (node.type === 'ai_dialogue') {
    return (
      <div className="branch-editor">
        <div className="branch-head">
          <div>
            <div className="section-label">AI 实时交锋与意图裁判</div>
            <div className="muted small">大模型同步扮演 NPC 并担任隐形裁判，命中 rubric 即切入对应支线。</div>
          </div>
          <Button size="sm" icon="plus" onClick={addOutcome}>
            新增判定走向
          </Button>
        </div>
        <div className="ai-config-grid">
          <label className="field">
            <span className="field-label">受审 / 对戏角色</span>
            <select className="select select-sm" value={node.npcCharacterId || ''} onChange={(e) => onChange({ npcCharacterId: e.target.value })}>
              <option value="">未绑定</option>
              {project.characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">最大轮数</span>
            <input
              className="input input-sm mono"
              type="number"
              min={1}
              max={10}
              value={node.maxTurns}
              onChange={(e) => onChange({ maxTurns: Math.max(1, Math.min(10, Number(e.target.value) || 3)) })}
            />
          </label>
          <label className="field">
            <span className="field-label">轮数耗尽保底去向</span>
            <TargetSelect value={node.fallbackTargetNodeId} nodes={project.nodes} excludeId={node.id} onChange={(v) => onChange({ fallbackTargetNodeId: v })} />
          </label>
        </div>
        <label className="field">
          <span className="field-label">NPC 开场第一句审讯 / 质问词</span>
          <input className="input" value={node.openingLine || ''} onChange={(e) => onChange({ openingLine: e.target.value })} placeholder="给你三句话的时间……" />
        </label>
        <label className="field">
          <span className="field-label">本场博弈目标</span>
          <textarea className="textarea" rows={2} value={node.goalDescription || ''} onChange={(e) => onChange({ goalDescription: e.target.value })} />
        </label>
        <div className="outcome-list">
          {node.outcomes.map((outcome, index) => (
            <div key={outcome.id} className="outcome-row">
              <div className="outcome-head">
                <span className="outcome-index mono">AI · {String(index + 1).padStart(2, '0')}</span>
                <input className="input input-sm" value={outcome.label} onChange={(e) => updateOutcome(outcome.id, { label: e.target.value })} />
                <TargetSelect value={outcome.targetNodeId} nodes={project.nodes} excludeId={node.id} onChange={(v) => updateOutcome(outcome.id, { targetNodeId: v })} />
                <button type="button" className={`logic-toggle${outcome.effects.length ? ' is-on' : ''}`} onClick={() => setExpandedOutcome(expandedOutcome === outcome.id ? null : outcome.id)}>
                  {outcome.effects.length ? `${outcome.effects.length} 变更` : '无变更'}
                </button>
                <button type="button" className="icon-btn" onClick={() => removeOutcome(outcome.id)}>
                  <Icon name="trash" size={13} />
                </button>
              </div>
              <textarea
                className="textarea"
                rows={2}
                value={outcome.rubric}
                onChange={(e) => updateOutcome(outcome.id, { rubric: e.target.value })}
                placeholder="AI 裁判判定触发准则（rubric）…"
              />
              {expandedOutcome === outcome.id && (
                <EffectsEditor
                  effects={outcome.effects}
                  variables={project.variables}
                  onChange={(effects) => updateOutcome(outcome.id, { effects })}
                />
              )}
            </div>
          ))}
          {node.outcomes.length === 0 && <div className="branch-empty">没有判定走向时，AI 交锋只能走轮尽保底。</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="branch-editor">
      <div className="section-label">结局结算铭牌</div>
      <div className="ending-tag-grid">
        {(Object.keys(ENDING_TAG_META) as Array<keyof typeof ENDING_TAG_META>).map((tag) => (
          <button
            key={tag}
            type="button"
            className={`ending-tag-card${(node.endingTag || 'normal') === tag ? ' is-active' : ''}`}
            style={{ '--tag-color': ENDING_TAG_META[tag].color } as React.CSSProperties}
            onClick={() => onChange({ endingTag: tag })}
          >
            <span className="ending-tag-name">{ENDING_TAG_META[tag].label}</span>
            <span className="ending-tag-desc">
              {tag === 'true'
                ? '全线索集齐 / 核心信任拉满 / 揭开终极反转后抵达'
                : tag === 'good'
                  ? '达成正向主线目标、主角团全身而退'
                  : tag === 'normal'
                    ? '常规通关路线达成的标准结局'
                    : '关键抉择失误、搜证遗漏或审讯破裂'}
            </span>
          </button>
        ))}
      </div>
      <label className="field" style={{ marginTop: 12 }}>
        <span className="field-label">结局复盘寄语（summary）</span>
        <textarea
          className="textarea"
          rows={3}
          value={node.summary || ''}
          onChange={(e) => onChange({ summary: e.target.value })}
          placeholder="向达成该结局的观众展示的复盘寄语…"
        />
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 画面 / 镜头设置                                                     */
/* ------------------------------------------------------------------ */

export function ShotSettings({
  node,
  project,
  onChange,
}: {
  node: StoryNode;
  project: StoryProject;
  onChange: (patch: Partial<StoryNode>) => void;
}) {
  return (
    <div className="shot-settings">
      <div className="settings-grid">
        <label className="field">
          <span className="field-label">场景锚点</span>
          <select className="select select-sm" value={node.sceneId || ''} onChange={(e) => onChange({ sceneId: e.target.value || undefined })}>
            <option value="">未绑定场景</option>
            {project.scenes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">景别焦段</span>
          <select className="select select-sm" value={node.shotType} onChange={(e) => onChange({ shotType: e.target.value as StoryNode['shotType'] })}>
            <option value="close_up">特写 · 85mm</option>
            <option value="medium">中近景 · 50mm</option>
            <option value="wide">全景 · 24mm</option>
            <option value="pov">主观视角 · 35mm</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">运镜方式</span>
          <select className="select select-sm" value={node.cameraMotion} onChange={(e) => onChange({ cameraMotion: e.target.value as StoryNode['cameraMotion'] })}>
            <option value="static">固定 Static</option>
            <option value="zoom_in">推近 Zoom In</option>
            <option value="zoom_out">拉远 Zoom Out</option>
            <option value="pan_left">左摇 Pan Left</option>
            <option value="pan_right">右摇 Pan Right</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">镜头秒数</span>
          <input
            className="input input-sm mono"
            type="number"
            min={2}
            max={30}
            step={1}
            value={node.durationSec}
            onChange={(e) => onChange({ durationSec: Math.max(2, Math.min(30, Number(e.target.value) || 5)) })}
          />
        </label>
      </div>
      <div className="field">
        <span className="field-label">出镜角色</span>
        <div className="character-toggle-list">
          {project.characters.map((c) => (
            <label key={c.id} className={`character-toggle${node.characterIds.includes(c.id) ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={node.characterIds.includes(c.id)}
                onChange={(e) => {
                  const next = e.target.checked
                    ? [...node.characterIds, c.id]
                    : node.characterIds.filter((id) => id !== c.id);
                  onChange({ characterIds: next });
                }}
              />
              {c.avatarUrl && <img src={c.avatarUrl} alt={c.name} />}
              <span>{c.name}</span>
            </label>
          ))}
          {project.characters.length === 0 && <span className="muted small">资产库中还没有角色。</span>}
        </div>
      </div>
      <div className="toggle-grid">
        <label className="check-line">
          <input type="checkbox" checked={node.includeGlobalStyle} onChange={(e) => onChange({ includeGlobalStyle: e.target.checked })} />
          全局画风
        </label>
        <label className="check-line">
          <input type="checkbox" checked={node.includeSceneAnchor} onChange={(e) => onChange({ includeSceneAnchor: e.target.checked })} />
          场景基准
        </label>
        <label className="check-line">
          <input type="checkbox" checked={node.generateAudio} onChange={(e) => onChange({ generateAudio: e.target.checked })} />
          生成原生环境音
        </label>
        <label className="check-line">
          <input type="checkbox" checked={node.passDialogueAudioToVideo} onChange={(e) => onChange({ passDialogueAudioToVideo: e.target.checked })} />
          注入角色声线口型
        </label>
      </div>
    </div>
  );
}
