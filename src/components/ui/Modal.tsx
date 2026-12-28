'use client';

import { Button, Modal as HeroModal } from '@heroui/react';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

interface ModalProps {
  title: string;
  onDismiss: () => void;
  closeOnBackdrop?: boolean;
  locked?: boolean;
  onPaste?: React.ClipboardEventHandler<HTMLDivElement>;
  placement?: 'auto' | 'bottom' | 'top' | 'center';
  /** Skip the default grabber pill on mobile bottom sheets. */
  hideGrabber?: boolean;
  /** Omit default dialog chrome (useful for full-screen media lightboxes). */
  bare?: boolean;
  className?: string;
  children: ReactNode;
}

interface ModalHeaderProps {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  closeDisabled?: boolean;
  className?: string;
}

interface ModalSectionProps {
  className?: string;
  children: ReactNode;
}

function ModalRoot({
  title,
  onDismiss,
  closeOnBackdrop = false,
  locked,
  onPaste,
  placement,
  hideGrabber = false,
  bare = false,
  className,
  children,
}: ModalProps) {
  const isSheet = !placement || placement === 'auto' || placement === 'bottom';
  const containerClassName = placement === 'center'
    ? undefined
    : isSheet
      ? 'max-md:px-0 max-md:pb-0'
      : 'max-md:px-0';
  const dialogClassName = bare
    ? `gap-0 p-0 bg-transparent border-0 shadow-none backdrop-blur-none ${className ?? ''}`
    : isSheet
      ? `gap-0 p-0 rounded-3xl overflow-hidden flex flex-col min-h-0 max-h-[min(90dvh,calc(100dvh-2rem))] max-md:w-full max-md:max-w-none max-md:max-h-[92dvh] max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 ${className ?? ''}`
      : `gap-0 p-0 rounded-3xl overflow-hidden flex flex-col min-h-0 max-h-[min(90dvh,calc(100dvh-2rem))] ${className ?? ''}`;

  const showGrabber = !bare && isSheet && !hideGrabber;
  const content = (
    <>
      {showGrabber && (
        <div className="md:hidden pt-2.5 flex justify-center shrink-0" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-subtle/40" />
        </div>
      )}
      {children}
    </>
  );

  return (
    <HeroModal.Backdrop
      variant="blur"
      isOpen
      isDismissable={closeOnBackdrop && !locked}
      isKeyboardDismissDisabled={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onDismiss();
      }}
      className="z-[2100] print:hidden!"
    >
      <HeroModal.Container placement={placement} className={containerClassName}>
        <HeroModal.Dialog aria-label={title} className={dialogClassName}>
          {onPaste ? <div className="contents" onPaste={onPaste}>{content}</div> : content}
        </HeroModal.Dialog>
      </HeroModal.Container>
    </HeroModal.Backdrop>
  );
}

function ModalHeader({
  icon,
  title,
  subtitle,
  actions,
  onClose,
  closeLabel = '关闭',
  closeDisabled,
  className = '',
}: ModalHeaderProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-separator shrink-0 ${className}`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {icon && <div className="shrink-0">{icon}</div>}
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground leading-tight truncate">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[11px] text-muted mt-0.5 leading-snug">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {actions}
        {onClose && (
          <Button
            variant="ghost"
            isIconOnly
            size="sm"
            type="button"
            aria-label={closeLabel}
            isDisabled={closeDisabled}
            onPress={onClose}
            className="size-8 rounded-full text-muted hover:text-foreground hover:bg-surface-secondary min-w-0"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

function ModalBody({ className = '', children }: ModalSectionProps) {
  return (
    <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${className}`}>
      {children}
    </div>
  );
}

function ModalFooter({ className = '', children }: ModalSectionProps) {
  return (
    <div
      className={`shrink-0 border-t border-separator px-5 sm:px-6 py-3.5 max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] ${className}`}
    >
      {children}
    </div>
  );
}

export const Modal = Object.assign(ModalRoot, {
  Header: ModalHeader,
  Body: ModalBody,
  Footer: ModalFooter,
});
