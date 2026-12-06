import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelInfo, ModelModality, StoryProject } from '../types';
import { MODEL_CATALOG, MODEL_SLOTS, getModel, modelStatusText, modelsByModality, quoteJob } from '../data/models';
import { Badge, Button, Icon, Modal, Segmented, Toggle } from './ui/ui';

type SortKey = 'recommended' | 'availability' | 'speed' | 'price';

function PulseBar({ health }: { health: ModelInfo['health'] }) {
  return (
    <div className="pulse-bar" title="过去 24 小时通道健康脉冲（12 柱）">
      {health.map((h, i) => (
        <span key={i} className={`pulse-cell pulse-${h}`} />
      ))}
    </div>
  );
}

function formatMetrics(model: ModelInfo): string[] {
  if (model.live) return [];
  const list: string[] = [];
  if (model.tps) list.push(`${model.tps} tok/s`);
  list.push(model.latencyMs < 1000 ? `${model.latencyMs}ms` : `${(model.latencyMs / 1000).toFixed(1)}s`);
  return list;
}

export function ModelCard({
  model,
  boundSlot,
  onBind,
  onBindMusic,
}: {
  model: ModelInfo;
  boundSlot?: string;
  onBind?: (modelId: string) => void;
  onBindMusic?: (modelId: string) => void;
}) {
  return (
    <div className={`model-card${boundSlot ? ' is-bound' : ''}`}>
      <div className="model-card-head">
        <div className="model-name-line">
          <span className="model-family">{model.family}</span>
          {model.recommended && <Badge tone="amber">✦ 推荐</Badge>}
          <Badge tone="neutral">{model.channel}</Badge>
        </div>
        <div className="model-price" title={`${model.priceLabel}`}>
          {model.priceLabel}
        </div>
      </div>
      <div className="model-title">
        {model.name}
        {boundSlot && <Badge tone="green">已绑定 · {boundSlot}</Badge>}
      </div>
      <div className="model-metrics">
        <span className="metric-avail" style={{ color: model.live ? 'var(--primitive-cyan-400)' : model.successRate >= 90 ? 'var(--primitive-emerald-400)' : model.successRate >= 60 ? 'var(--primitive-amber-400)' : 'var(--primitive-rose-400)' }}>
          {model.live ? '后端网关直连' : modelStatusText(model)}
        </span>
        {formatMetrics(model).map((m) => (
          <span key={m} className="mono">
            {m}
          </span>
        ))}
        <span>{model.paramsCount} 项参数</span>
      </div>
      <div className="model-health-row">
        <PulseBar health={model.health} />
        <span className="model-cap-count">{model.capabilities.length} 项能力</span>
      </div>
      <div className="model-caps">
        {model.capabilities.map((c) => (
          <span key={c} className="cap-tag">
            {c}
          </span>
        ))}
      </div>
      <div className="model-actions">
        {model.modality === 'audio' ? (
          <>
            {onBind && (
              <Button size="sm" variant={boundSlot?.includes('配音') ? 'success' : 'ghost'} onClick={() => onBind(model.id)}>
                {boundSlot?.includes('配音') ? '✓ 默认配音' : '设为配音'}
              </Button>
            )}
            {onBindMusic && (
              <Button size="sm" variant={boundSlot?.includes('配乐') ? 'success' : 'ghost'} onClick={() => onBindMusic(model.id)}>
                {boundSlot?.includes('配乐') ? '✓ 默认配乐' : '设为配乐'}
              </Button>
            )}
          </>
        ) : onBind ? (
          <Button size="sm" variant={boundSlot ? 'success' : 'ghost'} onClick={() => onBind(model.id)}>
            {boundSlot ? `✓ ${boundSlot}` : '设为默认'}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" disabled>
            进入剧集后可绑定
          </Button>
        )}
      </div>
    </div>
  );
}

export default function ModelMarketplace({
  open,
  onClose,
  project,
  onBind,
}: {
  open: boolean;
  onClose: () => void;
  project?: StoryProject | null;
  onBind?: (slot: keyof StoryProject['defaults'], modelId: string) => void;
}) {
  const [modality, setModality] = useState<'all' | ModelModality>('all');
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState('all');
  const [highOnly, setHighOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>('recommended');
  const [catalog, setCatalog] = useState(MODEL_CATALOG);
  const [refreshing, setRefreshing] = useState(false);

  const defaults = project?.defaults;

  const families = useMemo(() => [...new Set(catalog.map((m) => m.family))], [catalog]);

  const filtered = useMemo(() => {
    let list = catalog;
    if (modality !== 'all') list = list.filter((m) => m.modality === modality);
    if (family !== 'all') list = list.filter((m) => m.family === family);
    if (highOnly) list = list.filter((m) => m.successRate >= 80);
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      list = list.filter((m) =>
        words.every((w) =>
          `${m.name} ${m.id} ${m.family} ${m.channel} ${m.capabilities.join(' ')}`.toLowerCase().includes(w),
        ),
      );
    }
    const sorted = [...list];
    if (sort === 'availability') sorted.sort((a, b) => b.successRate - a.successRate);
    else if (sort === 'speed') sorted.sort((a, b) => a.latencyMs - b.latencyMs);
    else if (sort === 'price') sorted.sort((a, b) => a.price - b.price);
    else
      sorted.sort((a, b) => {
        const score = (m: ModelInfo) => (m.recommended ? 20 : 0) + m.successRate + (m.channel === '官渠' ? 5 : 0);
        return score(b) - score(a);
      });
    return sorted;
  }, [catalog, modality, family, highOnly, search, sort]);

  const boundLabels = useMemo(() => {
    const map: Record<string, string> = {};
    if (!defaults) return map;
    if (defaults.videoModel) map[defaults.videoModel] = '默认视频';
    if (defaults.imageModel) map[defaults.imageModel] = '默认生图';
    if (defaults.chatModel) map[defaults.chatModel] = '默认编剧';
    if (defaults.ttsModel) map[defaults.ttsModel] = '默认配音';
    if (defaults.musicModel) map[defaults.musicModel] = '默认配乐';
    return map;
  }, [defaults]);

  const bind = (slot: keyof StoryProject['defaults'], modelId: string) => {
    onBind?.(slot, modelId);
  };

  const refresh = () => {
    setRefreshing(true);
    window.setTimeout(() => {
      setCatalog((prev) =>
        prev.map((m) => ({
          ...m,
          health: m.live ? m.health : m.health.map(() => {
            const r = Math.random();
            return r > 0.94 ? 'unhealthy' : r > 0.78 ? 'degraded' : r > 0.72 ? 'unknown' : 'healthy';
          }),
          successRate: m.live ? m.successRate : Math.max(72, Math.min(99.9, m.successRate + (Math.random() - 0.5) * 2)),
        })),
      );
      setRefreshing(false);
    }, 900);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={
        <span className="row">
          <Icon name="cube" size={18} />
          模型广场与全剧默认槽位
        </span>
      }
      subtitle={
        <span className="row wrap" style={{ gap: 10 }}>
          <Badge tone="green">
            <span className="dot dot-green" /> 本地模型注册表 · {catalog.length} 款模型
          </Badge>
          <span className="muted">
            {project ? `当前剧目：${project.title}` : '平台推荐默认槽位预览'} · 生成任务由本地引擎执行，接入真实网关只需替换适配器
          </span>
        </span>
      }
    >
      <div className="market-slots">
        {MODEL_SLOTS.map((slot) => {
          const boundId = defaults?.[slot.key];
          const model = boundId ? getModel(boundId, slot.modality) : null;
          return (
            <button
              key={slot.key}
              type="button"
              className={`market-slot${modality === slot.modality ? ' is-active' : ''}`}
              onClick={() => setModality(slot.modality)}
            >
              <div className="slot-head">
                <span className="slot-title">{slot.title}</span>
                {model && <Badge tone="green">✓</Badge>}
              </div>
              <div className="slot-model">{model ? model.name : '智能优选 · 未绑定'}</div>
              <div className="slot-desc">{slot.desc}</div>
            </button>
          );
        })}
      </div>

      <div className="market-toolbar">
        <div className="market-toolbar-row">
          <Segmented
            value={modality}
            onChange={(v) => setModality(v as 'all' | ModelModality)}
            options={[
              { value: 'all', label: `全部 (${catalog.length})` },
              { value: 'video', label: '视频' },
              { value: 'image', label: '生图' },
              { value: 'chat', label: '对话' },
              { value: 'audio', label: '语音' },
            ]}
          />
          <div className="market-search">
            <Icon name="search" size={14} />
            <input
              className="input input-sm"
              placeholder="搜索模型 / 线路 / 能力（空格分隔多词）"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select className="select select-sm" value={family} onChange={(e) => setFamily(e.target.value)} style={{ width: 140 }}>
            <option value="all">全部系列</option>
            {families.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <select className="select select-sm" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} style={{ width: 120 }}>
            <option value="recommended">综合推荐</option>
            <option value="availability">可用率最高</option>
            <option value="speed">响应最快</option>
            <option value="price">单价最低</option>
          </select>
          <Toggle checked={highOnly} onChange={setHighOnly} label="高可用 ≥80%" />
          <Button size="sm" icon="refresh" onClick={refresh} loading={refreshing}>
            刷新监控
          </Button>
        </div>
      </div>

      <div className="model-grid">
        {filtered.map((m) => {
          let boundLabel: string | undefined;
          if (defaults) {
            if (m.id === defaults.videoModel) boundLabel = '默认视频';
            else if (m.id === defaults.imageModel) boundLabel = '默认生图';
            else if (m.id === defaults.chatModel) boundLabel = '默认编剧';
            else if (m.id === defaults.ttsModel) boundLabel = '默认配音';
            else if (m.id === defaults.musicModel) boundLabel = '默认配乐';
          }
          const slotForModel =
            m.modality === 'video'
              ? 'videoModel'
              : m.modality === 'image'
                ? 'imageModel'
                : m.modality === 'chat'
                  ? 'chatModel'
                  : m.id.includes('suno') || m.id.includes('udio')
                    ? 'musicModel'
                    : 'ttsModel';
          return (
            <ModelCard
              key={m.id}
              model={m}
              boundSlot={boundLabel}
              onBind={
                onBind && m.modality !== 'audio'
                  ? (id) => bind(slotForModel as keyof StoryProject['defaults'], id)
                  : onBind && m.modality === 'audio'
                    ? (id) => bind('ttsModel', id)
                    : undefined
              }
              onBindMusic={
                onBind && m.modality === 'audio'
                  ? (id) => bind('musicModel', id)
                  : undefined
              }
            />
          );
        })}
        {filtered.length === 0 && (
          <div className="market-empty">没有符合筛选条件的模型，请调整搜索或筛选器。</div>
        )}
      </div>
      <div className="market-foot-note">
        提示：画布 / 导演台内所有单场模型选择默认为「跟随剧目默认」，在此更换默认槽位后全剧数十场戏会自动同步生效。
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* 局部模型选择器                                                      */
/* ------------------------------------------------------------------ */

export function ModelSelect({
  modality,
  value,
  defaultModelId,
  onChange,
  disabled,
}: {
  modality: ModelModality;
  value?: string;
  defaultModelId: string;
  onChange: (modelId: string | undefined) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  const models = modelsByModality(modality);
  const current = value ? getModel(value, modality) : getModel(defaultModelId, modality);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', handler);
    return () => window.removeEventListener('mousedown', handler);
  }, [open]);

  const list = models.filter((m) =>
    `${m.name} ${m.family} ${m.capabilities.join(' ')}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="model-select" ref={ref}>
      <button type="button" className="model-select-trigger" disabled={disabled} onClick={() => setOpen((v) => !v)}>
        <Icon name={modality === 'video' ? 'video' : modality === 'image' ? 'image' : modality === 'chat' ? 'terminal' : 'headphones'} size={13} />
        <span className="ellipsis">{value ? current.name : `跟随剧目默认 · ${current.name}`}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <div className="model-select-pop">
          <div className="model-select-search">
            <Icon name="search" size={13} />
            <input
              autoFocus
              className="input input-sm"
              placeholder="搜索模型…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`model-option${!value ? ' is-active' : ''}`}
            onClick={() => {
              onChange(undefined);
              setOpen(false);
            }}
          >
            <span className="model-option-name">跟随剧目默认 · {getModel(defaultModelId, modality).name}</span>
            <Badge tone="cyan">自动同步</Badge>
          </button>
          <div className="model-option-list">
            {list.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`model-option${value === m.id ? ' is-active' : ''}`}
                onClick={() => {
                  onChange(m.id);
                  setOpen(false);
                }}
              >
                <span className="model-option-name ellipsis">{m.name}</span>
                <span className="model-option-meta">
                  <span className={`pulse-dot pulse-${m.health[m.health.length - 1]}`} />
                  {m.live ? '网关直连' : `${m.successRate.toFixed(1)}%`}
                </span>
                <span className="model-option-price">{m.priceLabel}</span>
              </button>
            ))}
            {list.length === 0 && <div className="model-option-empty">无匹配模型</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function priceForModel(model: ModelInfo, type: 'keyframe' | 'video' | 'tts', duration = 5): string {
  const amount = quoteJob({
    type: type === 'keyframe' ? 'node_keyframe' : type === 'video' ? 'node_video' : 'node_tts',
    model,
    durationSec: duration,
    textLength: 40,
  });
  return `¥${amount.toFixed(2)}`;
}
