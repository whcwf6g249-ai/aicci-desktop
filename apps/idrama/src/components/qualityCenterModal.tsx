import React, { useMemo, useState } from 'react';
import type { QualityCategory, QualityIssue, QualityReport } from '../lib/quality';
import { CATEGORY_LABEL } from '../lib/quality';
import { downloadBlob } from '../lib/media';
import { Badge, Button, Icon, Modal } from './ui/ui';

const LEVEL_LABEL = { error: '阻断', warning: '风险', info: '建议' } as const;

function gradeTone(grade: QualityReport['grade']): 'green' | 'cyan' | 'amber' | 'rose' {
  if (grade === 'A') return 'green';
  if (grade === 'B') return 'cyan';
  if (grade === 'C') return 'amber';
  return 'rose';
}

export default function QualityCenterModal({
  open,
  onClose,
  report,
  onLocate,
}: {
  open: boolean;
  onClose: () => void;
  report: QualityReport;
  onLocate: (nodeId: string) => void;
}) {
  const [filter, setFilter] = useState<'all' | QualityCategory>('all');
  const [errorsOnly, setErrorsOnly] = useState(false);

  const issues = useMemo(() => {
    const order = { error: 0, warning: 1, info: 2 } as const;
    return report.issues
      .filter((i) => (filter === 'all' ? true : i.category === filter))
      .filter((i) => (errorsOnly ? i.level === 'error' : true))
      .sort((a, b) => order[a.level] - order[b.level]);
  }, [report.issues, filter, errorsOnly]);

  const exportReport = () => {
    const lines = [
      '# 互动剧内容质检报告',
      '',
      `- 综合得分：${report.score} / 100`,
      `- 质量等级：${report.grade}`,
      `- 阻断 ${report.stats.errors} · 风险 ${report.stats.warnings} · 建议 ${report.stats.infos}`,
      '',
      '## 维度得分',
      '',
      '| 维度 | 得分 | 问题数 |',
      '| --- | ---: | ---: |',
      ...report.categories.map((c) => `| ${c.label} | ${c.score} | ${c.issueCount} |`),
      '',
      '## 问题清单',
      '',
      ...(report.issues.length
        ? report.issues.map((i, idx) => `${idx + 1}. [${LEVEL_LABEL[i.level]}] ${CATEGORY_LABEL[i.category]} · ${i.nodeTitle ? `${i.nodeTitle}：` : ''}${i.message}\n   - 修复建议：${i.suggestion}${i.detail ? `\n   - 详情：${i.detail}` : ''}`)
        : ['- 未发现质量问题。']),
      '',
      '## 场次得分',
      '',
      '| 场次 | 得分 |',
      '| --- | ---: |',
      ...report.nodeScores.map((n) => `| ${n.title} | ${n.score} |`),
    ];
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), '内容质检报告.md');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="xl"
      title={<span className="row"><Icon name="check" size={18} /> 内容质检中心</span>}
      subtitle={<span className="row wrap" style={{ gap: 10 }}><Badge tone={gradeTone(report.grade)}>{report.grade} 级 · {report.score} 分</Badge><span className="muted">结构、提示词、资产、声音、交互、交付六维联合体检</span></span>}
      footer={
        <>
          <Button variant="ghost" icon="download" onClick={exportReport}>导出质检报告 (.md)</Button>
          <div className="spacer" />
          <Button variant="outline" onClick={onClose}>关闭</Button>
        </>
      }
    >
      <div className="quality-hero">
        <div className={`quality-score grade-${report.grade}`}>
          <b>{report.score}</b>
          <span>综合质量分</span>
        </div>
        <div className="quality-categories">
          {report.categories.map((c) => (
            <button
              key={c.key}
              type="button"
              className={`quality-category${filter === c.key ? ' is-active' : ''}`}
              onClick={() => setFilter(filter === c.key ? 'all' : c.key)}
            >
              <div className="quality-cat-head">
                <span>{c.label}</span>
                <b className={c.score >= 85 ? 'is-good' : c.score >= 65 ? 'is-mid' : 'is-bad'}>{c.score}</b>
              </div>
              <div className="quality-bar"><span style={{ width: `${c.score}%` }} /></div>
              <div className="quality-cat-foot">{c.issueCount} 个问题</div>
            </button>
          ))}
        </div>
      </div>

      <div className="quality-toolbar">
        <div className="segmented">
          <button type="button" className={`segmented-item${filter === 'all' ? ' is-active' : ''}`} onClick={() => setFilter('all')}>全部维度</button>
          {(Object.keys(CATEGORY_LABEL) as QualityCategory[]).map((key) => (
            <button key={key} type="button" className={`segmented-item${filter === key ? ' is-active' : ''}`} onClick={() => setFilter(key)}>
              {CATEGORY_LABEL[key]}
            </button>
          ))}
        </div>
        <label className="check-line">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          仅看阻断项
        </label>
        <div className="spacer" />
        <span className="muted small">阻断 {report.stats.errors} · 风险 {report.stats.warnings} · 建议 {report.stats.infos}</span>
      </div>

      <div className="quality-issues">
        {issues.map((issue, idx) => (
          <div key={`${issue.code}-${issue.nodeId || ''}-${idx}`} className={`quality-issue is-${issue.level}`}>
            <span className="quality-level">{LEVEL_LABEL[issue.level]}</span>
            <div className="quality-issue-main">
              <div className="quality-issue-title">
                <Badge tone="neutral">{CATEGORY_LABEL[issue.category]}</Badge>
                {issue.nodeTitle && <span className="quality-node">{issue.nodeTitle}</span>}
                <span>{issue.message}</span>
              </div>
              <div className="quality-suggestion">{issue.suggestion}</div>
              {issue.detail && <div className="quality-detail">{issue.detail}</div>}
            </div>
            {issue.nodeId && (
              <Button size="sm" variant="ghost" icon="cursor" onClick={() => onLocate(issue.nodeId!)}>
                定位
              </Button>
            )}
          </div>
        ))}
        {issues.length === 0 && (
          <div className="quality-pass">
            <Icon name="check" size={22} color="var(--primitive-emerald-500)" />
            <div>
              <b>当前筛选下没有质量问题</b>
              <span>结构、提示词、资产与交付规格均已达到可制作状态。</span>
            </div>
          </div>
        )}
      </div>

      <div className="quality-node-table">
        <div className="section-label">场次质量分布</div>
        <div className="quality-node-grid">
          {report.nodeScores.map((n) => (
            <button key={n.nodeId} type="button" className="quality-node-card" onClick={() => onLocate(n.nodeId)}>
              <span className="ellipsis">{n.title}</span>
              <b className={n.score >= 85 ? 'is-good' : n.score >= 65 ? 'is-mid' : 'is-bad'}>{n.score}</b>
              <span className="quality-bar"><span style={{ width: `${n.score}%` }} /></span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export type { QualityIssue };
