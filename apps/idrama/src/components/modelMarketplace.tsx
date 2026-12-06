import React, { useEffect, useState } from 'react';
import type { ModelModality, ModelSlots, StoryProject } from '../types';
import { modelSlots, selectStudioModel } from '../data/models';
import { useStudioModels } from '../state/studioModels';
import { Badge, Button, Icon, Modal, Segmented } from './ui/ui';

export default function ModelMarketplace({ open, onClose, project, onBind }: {
  open: boolean;
  onClose: () => void;
  project?: StoryProject | null;
  onBind?: (slot: keyof ModelSlots, modelId: string) => void;
}) {
  const [slot, setSlot] = useState<keyof ModelSlots | 'all'>('all');
  const [search, setSearch] = useState('');
  const { models, message, loading, refresh } = useStudioModels();
  useEffect(() => { if (open) void refresh(); }, [open, refresh]);
  const query = search.trim().toLocaleLowerCase();
  const entries = models.filter(model => (slot === 'all' || model.slot === slot)
    && (!query || (model.id + ' ' + model.name).toLocaleLowerCase().includes(query)));
  return (
    <Modal open={open} onClose={onClose} width="xl" title="模型广场"
      subtitle={project ? '为《' + project.title + '》选择默认模型' : '当前 AICCI 密钥可用的模型'}>
      <div className="market-slots">
        {modelSlots.map(item => {
          const selected = selectStudioModel(models, item.key, item.key === 'videoModel' ? project?.videoModelId || project?.defaults[item.key] : project?.defaults[item.key]);
          return <button key={item.key} type="button" className={'market-slot' + (slot === item.key ? ' is-active' : '')} onClick={() => setSlot(item.key)}>
            <div className="slot-title">{item.title}</div>
            <div className="slot-model">{selected?.name || '未选择可用模型'}</div>
            <div className="slot-desc">{item.description}</div>
          </button>;
        })}
      </div>
      <div className="market-toolbar">
        <div className="market-toolbar-row">
          <Segmented value={slot} onChange={value => setSlot(value as typeof slot)} options={[
            { value: 'all', label: '全部 (' + models.length + ')' },
            ...modelSlots.map(item => ({ value: item.key, label: item.title })),
          ]} />
          <div className="market-search">
            <Icon name="search" size={14} />
            <input className="input input-sm" aria-label="搜索真实模型" placeholder="搜索模型名或 ID" value={search} onChange={event => setSearch(event.target.value)} />
          </div>
          <Button size="sm" icon="refresh" loading={loading} onClick={() => void refresh(true)}>同步上游目录</Button>
        </div>
      </div>
      <div className="model-grid">
        {entries.map(model => {
          const active = project && (model.slot === 'videoModel' ? project.videoModelId || project.defaults.videoModel : project.defaults[model.slot]) === model.id;
          return <article key={model.id} className={'model-card' + (active ? ' is-bound' : '')}>
            <div className="model-title">{model.name}{active && <Badge tone="green">已绑定</Badge>}</div>
            <div className="model-metrics"><span className="mono">{model.id}</span></div>
            <div className="model-caps">
              <span className="cap-tag">{modelSlots.find(item => item.key === model.slot)?.title}</span>
              {model.requiresVoiceReference && <span className="cap-tag">需要音色参考</span>}
              {model.supportsPrice && <span className="cap-tag">按任务参数报价</span>}
            </div>
            {onBind && <Button size="sm" variant={active ? 'success' : 'ghost'} onClick={() => onBind(model.slot, model.id)}>
              {active ? '当前默认' : '设为默认'}
            </Button>}
          </article>;
        })}
        {!entries.length && <div className="market-empty" role="status">
          {loading ? '正在读取上游目录…' : message || (models.length ? '没有符合筛选条件的模型。' : '当前密钥没有导演台可用模型。')}
        </div>}
      </div>
    </Modal>
  );
}

export function ModelSelect({ modality, value, defaultModelId, onChange, disabled }: {
  modality: ModelModality;
  value?: string;
  defaultModelId: string;
  onChange: (modelId: string | undefined) => void;
  disabled?: boolean;
}) {
  const { models, loading } = useStudioModels();
  const slot = modelSlots.find(item => item.modality === modality)?.key;
  const choices = models.filter(item => item.slot === slot);
  const base = slot ? selectStudioModel(models, slot, defaultModelId) : undefined;
  return <select className="select select-sm" aria-label="选择模型" disabled={disabled || !choices.length} value={value ?? ''}
    onChange={event => onChange(event.target.value || undefined)}>
    <option value="">{loading ? '正在读取模型…' : base ? '跟随默认 · ' + base.name : '选择可用模型'}</option>
    {value && !choices.some(model => model.id === value) && <option value={value} disabled>原模型已不可用</option>}
    {choices.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
  </select>;
}
