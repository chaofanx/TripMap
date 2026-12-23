import { AlertDialog, Button } from '@heroui/react';
import type { ReactElement } from 'react';

interface ConfirmActionProps {
  title: string;
  description: string;
  action: string;
  actionVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  children?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function ConfirmAction({
  title, description, action, actionVariant = 'danger', onConfirm, children, open, onOpenChange,
}: ConfirmActionProps) {
  const dialog = (
    <AlertDialog.Backdrop variant="blur" isOpen={open} onOpenChange={onOpenChange} className="z-[2500]">
      <AlertDialog.Container className="max-sm:px-0 max-sm:pb-0">
        <AlertDialog.Dialog className="max-w-sm max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
          <AlertDialog.Header>
            <AlertDialog.Heading>{title}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body className="max-h-[50dvh] overflow-auto whitespace-pre-line wrap-anywhere">
            {description}
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button slot="close" variant="secondary">取消</Button>
            <Button slot="close" variant={actionVariant} onPress={onConfirm}>{action}</Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
  return children ? <AlertDialog>{children}{dialog}</AlertDialog> : dialog;
}
