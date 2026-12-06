import React, { useMemo, useState } from 'react';
import type { RuntimeVariables, StoryProject } from '../types';
import { initialVariables } from '../lib/effects';
import { useStudio } from '../state/studioContext';
import StoryPlayer from './storyPlayer';
import { Badge, Icon } from './ui/ui';

export default function LiveTheatre({ startNodeId }: { startNodeId?: string }) {
  const { project, toast } = useStudio();
  const [debugVars, setDebugVars] = useState<RuntimeVariables>(() =>
    project ? initialVariables(project.variables) : {},
  );
  const [nonce, setNonce] = useState(0);
  const [barOpen, setBarOpen] = useState(true);
  if (!project) return null;

  const patch = (key: string, value: number | boolean | string) => {
    setDebugVars((prev) => ({ ...prev, [key]: value }));
    setNonce((n) => n + 1);
    toast(`状态变量热注入：${project.variables.find((v) => v.key === key)?.label || key} → ${String(value)}`, 'info');
  };

  const externalPatch = useMemo(() => ({ values: debugVars, nonce }), [debugVars, nonce]);

  return (
    <div className="theatre-view">
      {barOpen && (
        <div className="debug-bar">
          <div className="debug-bar-head">
            <span className="debug-title"><span className="dot dot-green" /> 实机剧场 · 状态变量实时拨动测试</span>
            <Badge tone="rose">导演调试模式</Badge>
            <div className="spacer" />
            <span className="muted tiny">拨动后立即热注入下方正在运行的播放器，无需重打前十场戏</span>
            <button type="button" className="icon-btn" onClick={() => setBarOpen(false)} title="收起调试栏">
              <Icon name="chevronUp" size={13} />
            </button>
          </div>
          <div className="debug-vars">
            {project.variables.map((v) => (
              <div key={v.key} className="debug-var">
                <span className="debug-var-label" title={v.key}>{v.label}</span>
                {v.type === 'number' ? (
                  <input
                    className="input input-sm mono debug-number"
                    type="number"
                    value={Number(debugVars[v.key] ?? v.initial)}
                    onChange={(e) => patch(v.key, Number(e.target.value) || 0)}
                  />
                ) : v.type === 'boolean' ? (
                  <button
                    type="button"
                    className={`debug-bool${debugVars[v.key] ? ' is-on' : ''}`}
                    onClick={() => patch(v.key, !debugVars[v.key])}
                  >
                    {String(Boolean(debugVars[v.key]))}
                  </button>
                ) : (
                  <input
                    className="input input-sm debug-string"
                    value={String(debugVars[v.key] ?? '')}
                    onChange={(e) => patch(v.key, e.target.value)}
                  />
                )}
              </div>
            ))}
            {project.variables.length === 0 && <span className="muted small">该剧尚未声明状态变量。</span>}
          </div>
        </div>
      )}
      {!barOpen && (
        <button type="button" className="debug-bar-toggle" onClick={() => setBarOpen(true)}>
          <Icon name="chevronDown" size={12} /> 展开变量调试栏
        </button>
      )}
      <div className="theatre-stage">
        <StoryPlayer
          key={`${startNodeId || project.entryNodeId}`}
          project={project}
          startNodeId={startNodeId}
          debugMode
          externalPatch={externalPatch}
        />
      </div>
    </div>
  );
}
