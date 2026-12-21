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
  const isSheet = !placement || placement === 'auto' || placement === 'bottom';
  const containerClassName = placement === 'center'
    ? undefined
    : isSheet
      ? 'max-sm:px-0 max-sm:pb-0'
      : 'max-sm:px-0';
  const dialogClassName = isSheet
    ? `gap-0 p-0 ${className ?? ''} max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0`
    : `gap-0 p-0 ${className ?? ''}`;

  return (
    <HeroModal.Backdrop
      variant="blur"
      isOpen
      isDismissable={closeOnBackdrop && !locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => { if (!open && !locked) onDismiss(); }}
      className="z-[2100] print:hidden!"
    >
      <HeroModal.Container placement={placement} className={containerClassName}>
        <HeroModal.Dialog aria-label={title} className={dialogClassName}>
          {onPaste ? <div className="contents" onPaste={onPaste}>{children}</div> : children}
        </HeroModal.Dialog>
      </HeroModal.Container>
    </HeroModal.Backdrop>
  );
}
