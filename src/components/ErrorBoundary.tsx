import { Button } from '@heroui/react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render/lifecycle errors so a single broken view never leaves a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[TripMap] Uncaught render error', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleBackHome = () => {
    window.location.href = '/';
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-dvh w-screen flex items-center justify-center p-4 bg-[#f7f8fa] text-[#16181d]">
        <div className="max-w-lg w-full rounded-3xl border border-[#eceef2] bg-white p-7 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/12 border border-rose-500/20 text-rose-600 flex items-center justify-center mx-auto">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="w-6 h-6"
              aria-hidden="true"
            >
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            </svg>
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-[#16181d]">页面遇到了一点问题</h1>
            <p className="text-xs text-[#5f6672]">
              已捕获到未处理的渲染错误，你的行程仍保存在数据库中，刷新页面即可恢复。
            </p>
            <pre className="text-left text-[11px] leading-relaxed text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 max-h-40 overflow-auto whitespace-pre-wrap break-words">
              {error.message || String(error)}
            </pre>
          </div>
          <div className="flex gap-2 justify-center">
            <Button variant="ghost" size="sm"
              type="button"
              onPress={this.handleReload}
              className="px-4 py-2 bg-[#16181d] hover:bg-[#272b34] text-white text-sm font-bold min-w-0"
            >
              刷新页面
            </Button>
            <Button variant="ghost" size="sm"
              type="button"
              onPress={this.handleBackHome}
              className="px-4 py-2 hover:bg-[#f1f3f6] text-sm font-bold min-w-0"
            >
              返回主页
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
