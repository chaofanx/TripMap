import { AlertDialog } from 'radix-ui';
import type { ReactElement } from 'react';
import { Button } from './button';

interface ConfirmActionProps {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  children?: ReactElement;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function ConfirmAction({
  title, description, action, onConfirm, children, open, onOpenChange,
}: ConfirmActionProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      {children && <AlertDialog.Trigger asChild>{children}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[2300] bg-slate-900/30" />
        <AlertDialog.Content className="glass-thick fixed top-1/2 left-1/2 z-[2310] w-[min(24rem,90vw)] -translate-x-1/2 -translate-y-1/2 rounded-3xl p-5 shadow-xl">
          <AlertDialog.Title className="font-bold text-slate-900">{title}</AlertDialog.Title>
          <AlertDialog.Description className="my-4 max-h-[50dvh] overflow-auto whitespace-pre-line text-sm text-slate-700 wrap-anywhere">
            {description}
          </AlertDialog.Description>
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="secondary">取消</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button type="button" variant="destructive" onClick={onConfirm}>{action}</Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
