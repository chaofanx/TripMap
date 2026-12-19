import { Modal as HeroModal } from '@heroui/react';
import type { ReactNode } from 'react';

interface ModalProps {
  title: string;
  onDismiss: () => void;
  closeOnBackdrop?: boolean;
  locked?: boolean;
  onPaste?: React.ClipboardEventHandler<HTMLDivElement>;
  placement?: 'auto' | 'bottom' | 'top' | 'center';
  className?: string;
  children: ReactNode;
}

export function Modal({
  title, onDismiss, closeOnBackdrop = false, locked, onPaste, placement, className, children,
}: ModalProps) {
  return (
    <HeroModal.Backdrop
      variant="blur"
      isOpen
      isDismissable={closeOnBackdrop && !locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => { if (!open && !locked) onDismiss(); }}
      className="z-[2100] print:hidden!"
    >
      <HeroModal.Container placement={placement} className="max-sm:px-0">
        <HeroModal.Dialog aria-label={title} className={`gap-0 p-0 ${className ?? ''}`}>
          {onPaste ? <div className="contents" onPaste={onPaste}>{children}</div> : children}
        </HeroModal.Dialog>
      </HeroModal.Container>
    </HeroModal.Backdrop>
  );
}
