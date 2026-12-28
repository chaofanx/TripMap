'use client';

import { Button } from '@heroui/react';
import { useEffect } from 'react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[app] route error:', error);
  }, [error]);

  return (
    <main className="min-h-[60dvh] w-full flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-3xl bg-surface border border-hairline/80 shadow-surface p-6 text-center space-y-3">
        <h1 className="text-lg font-extrabold text-foreground">页面加载遇到问题</h1>
        <p className="text-xs text-muted leading-relaxed">
          {error.digest ? `错误编号：${error.digest}` : '请重试或刷新页面；若持续出现请联系管理员排查。'}
        </p>
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button variant="primary" size="sm" onPress={() => reset()} className="rounded-xl">
            重试
          </Button>
          <Button
            variant="outline"
            size="sm"
            onPress={() => window.location.reload()}
            className="rounded-xl"
          >
            刷新页面
          </Button>
        </div>
      </div>
    </main>
  );
}
