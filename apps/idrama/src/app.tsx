import React, { useEffect, useState } from 'react';
import { StudioProvider, useStudio } from './state/studioContext';
import { StudioModelsProvider } from './state/studioModels';
import ProjectCenter from './components/projectCenter';
import Workbench from './components/workbench';
import AdaptationWorkbench from './components/adaptationWorkbench';
import ErrorBoundary from './components/errorBoundary';
import { initServerSync } from './lib/serverSync';
import { restoreAdaptations } from './lib/adaptationStore';
import { Icon } from './components/ui/ui';
import './styles/tokens.css';
import './styles/components.css';
import './styles/views.css';
import './styles/studio.css';

export function navigate(path: string): void {
  if (window.location.hash === `#${path}`) return;
  window.location.hash = path.startsWith('#') ? path.slice(1) : path;
}

function useHashRoute(): string {
  const [route, setRoute] = useState(() => window.location.hash.replace(/^#/, '') || '/interactive-drama');
  useEffect(() => {
    const handler = () => setRoute(window.location.hash.replace(/^#/, '') || '/interactive-drama');
    window.addEventListener('hashchange', handler);
    return () => window.removeEventListener('hashchange', handler);
  }, []);
  return route;
}

function ToastHost() {
  const { toasts, dismissToast } = useStudio();
  if (!toasts.length) return null;
  return (
    <div className="toast-host">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.type}`} onClick={() => dismissToast(t.id)}>
          <Icon
            name={t.type === 'success' ? 'check' : t.type === 'error' ? 'alert' : t.type === 'warning' ? 'alert' : 'info'}
            size={14}
            color={t.type === 'success' ? 'var(--primitive-emerald-500)' : t.type === 'error' ? 'var(--primitive-rose-500)' : t.type === 'warning' ? 'var(--primitive-amber-500)' : 'var(--primitive-cyan-500)'}
          />
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}

function RouteView() {
  const { project, loading, load } = useStudio();
  const route = useHashRoute();
  const match = route.match(/^\/interactive-drama\/([^/?#]+)/);
  const projectId = match?.[1];
  const adaptationMatch = route.match(/^\/adaptation\/([^/?#]+)/);

  useEffect(() => {
    if (projectId) load(projectId);
  }, [projectId, load]);

  if (adaptationMatch) return <AdaptationWorkbench draftId={adaptationMatch[1]} />;

  if (!projectId) return <ProjectCenter />;

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">ID</div>
        <div className="boot-text">正在载入导演工作台…</div>
      </div>
    );
  }
  if (!project || project.id !== projectId) {
    return (
      <div className="boot-screen">
        <div className="boot-mark">ID</div>
        <div className="boot-text">未找到该互动剧工程</div>
        <button className="btn btn-primary btn-md" onClick={() => navigate('/interactive-drama')}>
          返回项目中心
        </button>
      </div>
    );
  }
  return <Workbench />;
}

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    initServerSync();
    void restoreAdaptations().catch(console.warn).finally(() => setReady(true));
    const saved = localStorage.getItem('idrama:theme');
    if (saved === 'light') document.documentElement.dataset.theme = 'light';
  }, []);
  return (
    <StudioProvider>
      <StudioModelsProvider>
        <div className="app-root">
          <ErrorBoundary>
            {ready ? <RouteView /> : <div className="boot-screen">正在载入互动剧项目…</div>}
          </ErrorBoundary>
          <ToastHost />
        </div>
      </StudioModelsProvider>
    </StudioProvider>
  );
}
