'use client';

import { Button, Spinner } from '@heroui/react';
import { type ToolCallMessagePartProps, useAuiState } from '@assistant-ui/react';
import { Check } from 'lucide-react';
import type { SmartImportResult } from '@/services/llmService';
import { useAssistantBridge } from './bridge';

const DATA_IMAGE = /^data:image\//;

/** Screenshots the user attached so far; the review step can keep them as booking vouchers. */
function useThreadImages(): string[] {
  const messages = useAuiState(s => s.thread.messages);
  const urls = messages.flatMap(m => m.role !== 'user' ? [] : [...m.content, ...m.attachments.flatMap(a => a.content ?? [])]
    .map(part => part.type === 'image' ? part.image : part.type === 'file' ? part.data : '')
    .filter(url => DATA_IMAGE.test(url)));
  return [...new Set(urls)].slice(-3);
}

export function ImportCard({ result, isError, status }: ToolCallMessagePartProps<unknown, SmartImportResult>) {
  const { openImport } = useAssistantBridge();
  const images = useThreadImages();
  if (status.type === 'running') {
    return <div className="text-xs text-muted inline-flex items-center gap-1.5"><Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 正在整理识别结果…</div>;
  }
  if (isError || !result) return <p className="text-xs text-danger-soft-foreground">识别失败：{isError ? String(result) : '已中断'}</p>;
  const parts = [
    result.places.length && `${result.places.length} 个地点`,
    result.transports.length && `${result.transports.length} 段交通`,
    result.bookings.length && `${result.bookings.length} 条预订`,
  ].filter(Boolean);
  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3 space-y-2 text-xs">
      <p className="text-foreground font-semibold">识别到 {parts.join('、')}</p>
      {result.places.length > 0 && (
        <p className="text-muted wrap-anywhere">{result.places.slice(0, 8).map(p => p.name).join('、')}{result.places.length > 8 ? ' 等' : ''}</p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" size="sm" className="text-xs gap-1" onPress={() => openImport(result, images)}>
          <Check className="w-3.5 h-3.5" /> 核对坐标并导入
        </Button>
      </div>
    </div>
  );
}
