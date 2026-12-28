'use client';

import { Button } from '@heroui/react';
import { useState } from 'react';
import { ConfirmAction } from './ui/ConfirmAction';

interface Overwrite {
  message: string;
  apply: () => Promise<void>;
}

interface ConflictActionsProps {
  resolving: boolean;
  busyEditing: boolean;
  hasLocalChanges: boolean;
  resolveConflict: (useLocal: boolean) => Promise<Overwrite | undefined>;
}

export default function ConflictActions({
  resolving, busyEditing, hasLocalChanges, resolveConflict,
}: ConflictActionsProps) {
  const [overwrite, setOverwrite] = useState<Overwrite>();
  return (
    <>
      <ConfirmAction
        title="载入云端版本"
        description="载入云端版本将放弃本页所有未保存修改。已备份或确认放弃？"
        action="放弃本机修改"
        onConfirm={() => void resolveConflict(false)}
      >
        <Button type="button" variant="ghost" size="sm" isDisabled={resolving || busyEditing}>
          {resolving ? '处理中…' : '载入云端版本'}
        </Button>
      </ConfirmAction>
      {hasLocalChanges && (
        <ConfirmAction
          title="核对本机修改"
          description="准备使用本机修改覆盖云端行程。建议先备份，继续核对吗？"
          action="继续核对"
          onConfirm={async () => setOverwrite(await resolveConflict(true))}
        >
          <Button type="button" variant="danger-soft" size="sm" isDisabled={resolving || busyEditing}>
            用本机版本覆盖
          </Button>
        </ConfirmAction>
      )}
      <ConfirmAction
        title="确认覆盖云端行程"
        description={overwrite?.message ?? ''}
        action="覆盖云端版本"
        open={Boolean(overwrite)}
        onOpenChange={(open) => { if (!open) setOverwrite(undefined); }}
        onConfirm={() => void overwrite?.apply()}
      />
    </>
  );
}
