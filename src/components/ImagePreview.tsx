import { X } from 'lucide-react';
import { Modal } from './glass/dialog';

export function ImagePreview({ src, onDismiss }: { src: string; onDismiss: () => void }) {
  return (
    <Modal
      plain
      title="图片预览"
      onDismiss={onDismiss}
      closeOnBackdrop
      overlayClassName="z-[2200] flex items-center justify-center bg-black/90 p-4"
      className="max-w-full"
    >
      <button
        type="button"
        onClick={onDismiss}
        className="absolute top-[calc(1rem+env(safe-area-inset-top,0px))] right-4 size-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
        aria-label="关闭大图"
      >
        <X className="size-5" />
      </button>
      <img src={src} alt="攻略截图大图" className="max-w-full max-h-[88dvh] rounded-xl object-contain" />
    </Modal>
  );
}
