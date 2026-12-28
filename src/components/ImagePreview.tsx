'use client';

import { Button } from '@heroui/react';
import { X } from 'lucide-react';
import { Modal } from './ui/Modal';

export function ImagePreview({ src, onDismiss }: { src: string; onDismiss: () => void }) {
  return (
    <Modal
      title="图片预览"
      placement="center"
      bare
      onDismiss={onDismiss}
      closeOnBackdrop
      className="max-w-full"
    >
      <Button variant="ghost" isIconOnly size="sm"
        type="button"
        onPress={onDismiss}
        className="absolute top-[calc(1rem+env(safe-area-inset-top,0px))] right-4 size-10 tm-glass-media rounded-full flex items-center justify-center min-w-0"
        aria-label="关闭大图"
      >
        <X className="size-5" />
      </Button>
      <img src={src} alt="攻略截图大图" className="max-w-full max-h-[88dvh] rounded-xl object-contain" />
    </Modal>
  );
}
