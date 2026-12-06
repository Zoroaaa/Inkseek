import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** 全局渲染兜底：单个页面异常不再导致整站白屏。 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[inkseek] render error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-screen place-items-center bg-paper-deep px-6">
        <div className="w-full max-w-md rounded-2xl border border-ink-900/10 bg-white/70 p-8 text-center">
          <p className="display text-lg font-bold text-ink-900">页面出错了</p>
          <p className="mt-2 text-xs leading-relaxed text-ink-300">
            渲染过程中发生异常，已阻止整站白屏。可以刷新页面重试；如果反复出现，请回到首页。
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <button type="button" className="btn-primary btn-sm" onClick={() => window.location.reload()}>
              刷新页面
            </button>
            <a className="btn-ghost btn-sm" href="/">
              返回首页
            </a>
          </div>
        </div>
      </div>
    );
  }
}
