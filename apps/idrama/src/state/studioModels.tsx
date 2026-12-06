import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { StudioModel } from '../data/models';
import { serverBase, studioFetch } from '../lib/serverConfig';

type Catalog = { models: StudioModel[]; message: string; loading: boolean };

const StudioModels = createContext<(Catalog & { refresh: (fresh?: boolean) => Promise<void> }) | undefined>(undefined);

export function StudioModelsProvider({ children }: { children: React.ReactNode }) {
  const [catalog, setCatalog] = useState<Catalog>({ models: [], message: '', loading: true });
  const request = useRef<AbortController>();
  const refresh = useCallback(async (fresh = false) => {
    if (request.current && !fresh) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setCatalog(value => ({ ...value, loading: true, message: '' }));
    try {
      const response = await studioFetch(serverBase() + '/api/models' + (fresh ? '?fresh=1' : ''), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data?.models)) throw new Error(data?.message || '模型目录读取失败');
      if (!controller.signal.aborted) setCatalog({ models: data.models, message: data.message || '', loading: false });
    } catch (error) {
      if (!controller.signal.aborted) setCatalog({ models: [], message: error instanceof Error ? error.message : '模型目录读取失败', loading: false });
    } finally {
      if (request.current === controller) request.current = undefined;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const visible = () => { if (!document.hidden) void refresh(); };
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      request.current?.abort();
      request.current = undefined;
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  return <StudioModels.Provider value={{ ...catalog, refresh }}>{children}</StudioModels.Provider>;
}

export function useStudioModels() {
  const catalog = useContext(StudioModels);
  if (!catalog) throw new Error('导演台模型目录未初始化');
  return catalog;
}
