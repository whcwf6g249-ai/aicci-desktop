import React, { useMemo, useState } from 'react';
import type { LintReport, StoryProject } from '../types';
import { buildFanqieZip, buildH5ReleaseZip } from '../lib/exporter';
import { buildCanvasSnapshot } from '../lib/canvasExport';
import { getReleaseCoverage } from '../lib/releaseCoverage';
import { downloadBlob } from '../lib/media';
import { useStudio } from '../state/studioContext';
import { Badge, Button, Icon, Modal } from './ui/ui';

type PackageKind = 'draft' | 'release' | 'materials';

export default function ExportModal({
  open, onClose, project, lint, onLocate, onPreview,
}: {
  open: boolean;
  onClose: () => void;
  project: StoryProject;
  lint: LintReport;
  onLocate: (id: string) => void;
  onPreview: () => void;
}) {
  const { toast } = useStudio();
  const [busy, setBusy] = useState<PackageKind | null>(null);
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { reachable, missing, adopted } = useMemo(() => getReleaseCoverage(project), [project]);
  const topologyOk = lint.errorCount === 0 && lint.totalEndings > 0 && lint.reachableEndings === lint.totalEndings;
  const publishable = topologyOk && reachable.length > 0 && missing.length === 0;

  async function exportPackage(kind: PackageKind) {
    setBusy(kind);
    setProgress(0);
    setError(null);
    setLabel('准备媒体');
    try {
      const report = (percent: number, step?: string) => {
        setProgress(percent);
        if (step) setLabel(step);
      };
      const result = kind === 'materials'
        ? await buildFanqieZip(project, lint, report)
        : await buildH5ReleaseZip(project, report, { requireComplete: kind === 'release' });
      const filename = kind === 'draft'
        ? result.filename.replace(/-h5-release\.zip$/, '-h5-preview.zip')
        : result.filename;
      downloadBlob(result.blob, filename);
      toast(`已生成并下载 ${filename}`, 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : '导出失败');
    } finally {
      setBusy(null);
    }
  }

  function exportCanvas() {
    const snapshot = buildCanvasSnapshot(project);
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    downloadBlob(blob, `${project.title}-canvas-snapshot.json`);
    toast('已生成自由画布快照 JSON', 'success');
  }

  return (
    <Modal open={open} onClose={onClose} width="lg" title="发布与导出" subtitle={project.title}
      footer={<Button variant="outline" icon="close" onClick={onClose}>关闭</Button>}>
      <div className="studio-exports">
        {busy && <div className="export-progress" role="status">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span>{label}</span><span className="mono">{Math.round(progress)}%</span>
          </div>
          <div className="export-progress-bar"><span style={{ width: `${progress}%` }} /></div>
        </div>}
        {error && <div role="alert" className="pipeline-banner is-error"><Icon name="alert" size={13} /> {error}</div>}
        <div className="studio-export-grid">
          <section className="studio-export-card">
            <h3>分镜试玩</h3>
            <p>可使用文字、首帧和已有视频测试剧情。适合在开拍前审分支。</p>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button variant="outline" icon="play" onClick={onPreview}>从开场试玩</Button>
              <Button variant="ghost" icon="download" onClick={() => void exportPackage('draft')}
                disabled={Boolean(busy)} loading={busy === 'draft'}>下载 H5 试玩包</Button>
            </div>
          </section>
          <section className="studio-export-card">
            <h3>正式 H5 成片</h3>
            <p>检查可达分支和成片文件后打包。解压部署到静态网站，即可分享给观众。</p>
            <Button variant="primary" icon="download" onClick={() => void exportPackage('release')}
              disabled={!publishable || Boolean(busy)} loading={busy === 'release'}>下载 H5 正式成片</Button>
            <div className="studio-export-coverage">
              <Badge tone={missing.length ? 'amber' : 'green'}>{adopted} / {reachable.length} 场已成片</Badge>
              <Badge tone={topologyOk ? 'green' : 'rose'}>{lint.reachableEndings} / {lint.totalEndings} 个结局可达</Badge>
            </div>
          </section>
        </div>
        {!topologyOk && <div className="pipeline-banner is-error">
          <Icon name="branch" size={14} /> {lint.errorCount ? `请先修正 ${lint.errorCount} 项拓扑问题` : '请补齐可达结局'}
        </div>}
        {missing.length > 0 && <section aria-label="待成片场次">
          <div className="row" style={{ marginBottom: 7 }}><strong>待成片场次</strong><span className="muted"> · {missing.length}</span></div>
          <div className="studio-export-missing">
            {missing.map((node) => <button key={node.id} type="button" onClick={() => onLocate(node.id)}>
              <span>{node.title}</span><span className="row">去导演台 <Icon name="arrowRight" size={13} /></span>
            </button>)}
          </div>
        </section>}
        <details className="studio-export-secondary">
          <summary>其他交付文件</summary>
          <div className="row wrap" style={{ gap: 8 }}>
            <Button variant="outline" size="sm" icon="download" onClick={() => void exportPackage('materials')}
              disabled={Boolean(busy)} loading={busy === 'materials'}>下载切片与字幕资料</Button>
            <Button variant="ghost" size="sm" icon="external" onClick={exportCanvas}>导出自由画布快照</Button>
          </div>
        </details>
      </div>
    </Modal>
  );
}
