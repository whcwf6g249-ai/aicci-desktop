import React, { useState } from 'react';
import type { LintReport, StoryProject } from '../types';
import { ENDING_TAG_META } from '../constants';
import { Badge, Button, Icon, Modal } from './ui/ui';

export default function BalanceModal({
  open,
  onClose,
  project,
  lint,
  onLocate,
  onPreview,
}: {
  open: boolean;
  onClose: () => void;
  project: StoryProject;
  lint: LintReport;
  onLocate: (nodeId: string) => void;
  onPreview: () => void;
}) {
  const [expandedEnding, setExpandedEnding] = useState<string | null>(null);
  const balance = lint.balance;
  const unreachable = lint.issues.filter((i) => i.code === 'UNREACHABLE_NODE');
  const healthy = lint.errorCount === 0 && balance.reachableEndings === balance.totalEndings && project.nodes.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={
        <span className="row">
          <Icon name="variable" size={18} />
          分支数值精算与结局可达性模拟
        </span>
      }
      subtitle={
        <span className="row wrap" style={{ gap: 10 }}>
          <Badge tone={healthy ? 'green' : 'rose'}>{healthy ? '零死锁健康' : `${lint.errorCount + balance.deadlocks.length} 处死锁 / 错误`}</Badge>
          <span className="muted">状态感知 DFS 穷举 · 搜证必查双态分叉 · AI 裁判全意图分支 · 环路去重</span>
        </span>
      }
      footer={
        <>
          <span className="muted small">在冲印 Step 4 视频前，请确保此面板为全绿健康态。</span>
          <div className="spacer" />
          <Button variant="outline" icon="play" onClick={onPreview}>分屏实测</Button>
          <Button onClick={onClose}>关闭</Button>
        </>
      }
    >
      <div className="balance-metrics">
        <div className="balance-metric">
          <span className="metric-label">完整通关路径</span>
          <b>{balance.totalPaths}</b>
          <span className="metric-sub">条独立有效路线</span>
        </div>
        <div className="balance-metric">
          <span className="metric-label">单局步数区间</span>
          <b>{balance.minSteps} ~ {balance.maxSteps}</b>
          <span className="metric-sub">最快 ~ 最慢场次</span>
        </div>
        <div className="balance-metric">
          <span className="metric-label">可达结局数</span>
          <b>{balance.reachableEndings}/{balance.totalEndings}</b>
          <span className="metric-sub">实际可解锁 / 全剧总数</span>
        </div>
        <div className={`balance-metric${healthy ? ' is-healthy' : ' is-danger'}`}>
          <span className="metric-label">数值死锁状态</span>
          <b>{healthy ? '零死锁' : `${balance.deadlocks.length} 处`}</b>
          <span className="metric-sub">{healthy ? '全部条件分支均可满足' : '存在永远无法解锁的条件'}</span>
        </div>
      </div>

      {balance.deadlocks.length > 0 && (
        <section className="balance-section deadlock-section">
          <div className="balance-section-head">
            <span><Icon name="alert" size={14} /> 永远无法解锁的条件分支（前置加分不足）</span>
          </div>
          {balance.deadlocks.map((d, idx) => (
            <div key={idx} className="deadlock-row">
              <div>
                <div className="deadlock-title">「{d.nodeTitle}」的选项「{d.choiceLabel}」</div>
                <div className="deadlock-detail">
                  前置数值无法满足条件 <code>{d.condition}</code> —— {d.range}
                </div>
              </div>
              <Button size="sm" variant="danger" icon="cursor" onClick={() => { onLocate(d.nodeId); onClose(); }}>
                定位修复
              </Button>
            </div>
          ))}
        </section>
      )}

      {unreachable.length > 0 && (
        <section className="balance-section">
          <div className="balance-section-head">
            <span><Icon name="alert" size={14} /> 孤立不可达节点</span>
          </div>
          {unreachable.map((issue, idx) => (
            <div key={idx} className="deadlock-row is-warning">
              <div>
                <div className="deadlock-title">{issue.message}</div>
                <div className="deadlock-detail">{issue.detail}</div>
              </div>
              {issue.nodeId && (
                <Button size="sm" variant="ghost" icon="cursor" onClick={() => { onLocate(issue.nodeId!); onClose(); }}>定位修复</Button>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="balance-section">
        <div className="balance-section-head">
          <span>结局达成占比与最短解锁路线</span>
        </div>
        <div className="ending-stat-list">
          {balance.endingStats.map((stat) => {
            const meta = ENDING_TAG_META[stat.tag];
            const zero = stat.paths === 0;
            return (
              <div key={stat.nodeId} className={`ending-stat${zero ? ' is-zero' : ''}`}>
                <button type="button" className="ending-stat-head" onClick={() => setExpandedEnding(expandedEnding === stat.nodeId ? null : stat.nodeId)}>
                  <span className="ending-stat-tag" style={{ color: meta.color }}>{stat.tag.toUpperCase()}</span>
                  <span className="ending-stat-title">{stat.title}</span>
                  <span className="ending-stat-bar">
                    <span style={{ width: `${Math.max(2, stat.percent)}%`, background: meta.color }} />
                  </span>
                  <span className="ending-stat-num mono">{zero ? '0% 不可达' : `${stat.percent}% (${stat.paths} 路径 · 最短 ${stat.shortest} 步)`}</span>
                  <Icon name={expandedEnding === stat.nodeId ? 'chevronUp' : 'chevronDown'} size={13} />
                </button>
                {expandedEnding === stat.nodeId && (
                  <div className="ending-path">
                    {stat.samplePath.length ? (
                      stat.samplePath.map((title, i) => (
                        <span key={i} className="ending-path-step">
                          {i > 0 && <Icon name="arrowRight" size={10} />}
                          {title}
                        </span>
                      ))
                    ) : (
                      <span className="muted small">该结局当前不可达，请检查上游连线与条件阈值。</span>
                    )}
                    {zero && (
                      <Button size="sm" variant="ghost" icon="cursor" onClick={() => { onLocate(stat.nodeId); onClose(); }}>定位结局</Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {balance.endingStats.length === 0 && <div className="muted small">该剧还没有结局节点。</div>}
        </div>
      </section>

      <section className="balance-section">
        <div className="balance-section-head">
          <span>各场次入口变量极值范围矩阵</span>
        </div>
        <div className="range-table-wrap">
          <table className="range-table">
            <thead>
              <tr>
                <th>场次</th>
                <th>经过路径</th>
                <th>入口变量区间 / 状态</th>
                <th>可达性</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {balance.nodeRanges.map((range) => {
                const node = project.nodes.find((n) => n.id === range.nodeId);
                const cells: string[] = [];
                for (const [key, value] of Object.entries(range.numeric)) {
                  const def = project.variables.find((v) => v.key === key);
                  cells.push(`${def?.label || key} [${value.min}, ${value.max}]`);
                }
                for (const [key, values] of Object.entries(range.booleans)) {
                  if (values.length > 1) {
                    const def = project.variables.find((v) => v.key === key);
                    cells.push(`${def?.label || key}: true/false`);
                  }
                }
                return (
                  <tr key={range.nodeId}>
                    <td>{node?.title || range.nodeId}</td>
                    <td className="mono">{range.visits}</td>
                    <td className="range-cells">{cells.slice(0, 4).join(' · ') || '—'}</td>
                    <td>{range.reachable ? <Badge tone="green">可达</Badge> : <Badge tone="rose">孤立不可达</Badge>}</td>
                    <td>
                      {!range.reachable && (
                        <button type="button" className="link-btn" onClick={() => { onLocate(range.nodeId); onClose(); }}>定位修复</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </Modal>
  );
}
