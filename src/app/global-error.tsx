'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-CN">
      <body style={{ fontFamily: 'system-ui, -apple-system, sans-serif', margin: 0, padding: 24 }}>
        <main
          style={{
            maxWidth: 420,
            margin: '12vh auto 0',
            padding: 24,
            borderRadius: 20,
            border: '1px solid #e2e8f0',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>应用发生异常</h1>
          <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 16px' }}>
            {error.digest ? `错误编号：${error.digest}` : '请尝试刷新页面恢复。'}
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: '8px 16px',
                borderRadius: 10,
                border: 'none',
                background: '#2563eb',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '8px 16px',
                borderRadius: 10,
                border: '1px solid #cbd5e1',
                background: '#fff',
                cursor: 'pointer',
              }}
            >
              刷新页面
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
