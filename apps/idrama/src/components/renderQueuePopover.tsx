import React from 'react';
import { useRenderQueue } from '../state/renderQueueStore';
import { JOB_STATUS_LABEL, jobTypeLabel } from '../data/jobMeta';
import { Badge, Button, Icon } from './ui/ui';

export default function RenderQueuePopover({
  open,
  onClose,
  onLocate,
}: {
  open: boolean;
  onClose: () => void;
  onLocate: (nodeId: string) => void;
}) {
  const { jobs, cancelJob, retryJob, retryAllFailed, cancelAll } = useRenderQueue();
  if (!open) return null;
  const failed = jobs.filter((j) => j.status === 'failed' && j.retryable !== false).length;
  const active = jobs.filter((j) => ['queued', 'submitting', 'polling', 'downloading'].includes(j.status)).length;
  return (
    <div className="queue-popover">
      <div className="queue-head">
        <div>
          <div className="queue-title"><Icon name="layers" size={14} /> 多模态生产任务队列</div>
          <div className="muted tiny">{active} 运行中 · 视频由服务端调度</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose}><Icon name="close" size={13} /></button>
      </div>
      <div className="queue-toolbar">
        {failed > 0 && <Button size="sm" variant="ghost" icon="refresh" onClick={retryAllFailed}>重试失败 ({failed})</Button>}
        {active > 0 && <Button size="sm" variant="ghost" icon="stop" onClick={cancelAll}>全部取消</Button>}
      </div>
      <div className="queue-list">
        {jobs.length === 0 && <div className="muted small" style={{ padding: 16 }}>暂无任务。提交首帧、视频或配音后，可在此实时追踪 7 阶段生命周期。</div>}
        {[...jobs].reverse().slice(0, 16).map((job) => (
          <div key={job.id} className={`queue-item is-${job.status}`}>
            <div className="queue-item-head">
              <span className={`queue-status-dot dot-${job.status === 'completed' ? 'green' : job.status === 'failed' ? 'rose' : job.status === 'cancelled' ? 'gray' : job.status === 'queued' ? 'amber' : 'cyan'}`} />
              <span className="queue-type">{jobTypeLabel(job.type)}</span>
              <span className="queue-target ellipsis">{job.targetLabel}</span>
              <Badge tone={job.status === 'completed' ? 'green' : job.status === 'failed' ? 'rose' : job.status === 'cancelled' ? 'neutral' : 'cyan'}>
                {JOB_STATUS_LABEL[job.status]}
              </Badge>
            </div>
            <div className="queue-progress">
              <span style={{ width: `${job.progress}%` }} />
            </div>
            <div className="queue-meta">
              <span className="mono">{job.type === 'node_video' && !job.progress ? '—' : `${Math.round(job.progress)}%`}</span>
              <span className="ellipsis">{job.modelName}</span>
              <span className="mono">{job.type === 'node_video' && !job.quoted && !('quoteKnown' in job && job.quoteKnown) ? '未返回报价' : `¥${job.quoted.toFixed(2)}`}</span>
              {job.error && <span className="queue-error">{job.error}</span>}
              <div className="spacer" />
              {['queued', 'submitting', 'polling', 'downloading'].includes(job.status) && job.nodeId && (
                <button type="button" onClick={() => onLocate(job.nodeId!)}>定位</button>
              )}
              {(job.type === 'node_video' ? job.status === 'queued' || job.status === 'polling' : ['queued', 'submitting', 'polling', 'downloading'].includes(job.status)) && (
                <button type="button" onClick={() => cancelJob(job.id)}>{job.type === 'node_video' && job.status === 'polling' ? '停止跟踪' : '取消'}</button>
              )}
              {['failed', 'cancelled'].includes(job.status) && job.retryable !== false && (
                <button type="button" onClick={() => retryJob(job.id)}>↻ 重试</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
