import React from 'react';

interface State {
  error: Error | null;
  info: string;
}

/** 顶层错误边界：任何视图渲染崩溃时保留工程数据，并提供安全退出 / 重载 */
export default class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null, info: '' };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[互动剧导演工坊] 渲染异常', error, info.componentStack);
    this.setState({ info: info.componentStack || '' });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="crash-screen">
        <div className="crash-card">
          <div className="crash-kicker">STUDIO GUARD</div>
          <h1>工作台遇到异常，但工程数据未被删除</h1>
          <p>你的工程仍保存在浏览器本地存储中。可以重新加载恢复，或返回项目中心先导出 JSON 备份。</p>
          <pre className="crash-detail">{this.state.error.message}</pre>
          <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
            <button type="button" className="btn btn-primary btn-md" onClick={() => window.location.reload()}>
              重新加载
            </button>
            <button
              type="button"
              className="btn btn-outline btn-md"
              onClick={() => {
                window.location.hash = '/interactive-drama';
                window.location.reload();
              }}
            >
              返回项目中心
            </button>
          </div>
        </div>
      </div>
    );
  }
}
