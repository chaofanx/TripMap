'use client';

import { Button, Input } from '@heroui/react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { MessageCircleQuestion } from 'lucide-react';
import { useState } from 'react';
import type { AskUserArgs } from '@/services/assistantTools';

export interface QuestionAnswers {
  answers: { question: string; answer: string }[];
}

const chip = (on: boolean) => `px-3 py-1 h-auto min-w-0 rounded-full text-xs border ${
  on ? 'bg-foreground text-background border-foreground font-semibold' : 'bg-surface-secondary text-ink-secondary border-hairline'
}`;

export function QuestionsCard({ args, result, status, addResult }: ToolCallMessagePartProps<AskUserArgs, QuestionAnswers>) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const questions = (args?.questions ?? []).filter(q => q?.id && q.question);

  if (result) {
    return (
      <div className="tm-inset rounded-xl p-2.5 text-xs space-y-1">
        {result.answers.map(a => (
          <p key={a.question}><span className="text-muted">{a.question}</span> {a.answer || '（跳过）'}</p>
        ))}
      </div>
    );
  }
  const answering = status.type === 'requires-action';
  const answers = () => questions.map(q => ({
    question: q.question,
    answer: [...(picked[q.id] ?? []), custom[q.id]?.trim()].filter(Boolean).join('、'),
  }));

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3 space-y-3 text-xs">
      <div className="flex items-start gap-1.5 text-ink-secondary">
        <MessageCircleQuestion className="w-4 h-4 shrink-0 text-accent" />
        这些信息会影响安排，不想回答的可以留空。
      </div>
      {questions.map((q, idx) => {
        const chosen = picked[q.id] ?? [];
        return (
          <div key={q.id} className="space-y-1.5">
            <div className="text-[13px] font-semibold text-foreground"><span className="text-accent mr-1">Q{idx + 1}</span>{q.question}</div>
            {!!q.options?.length && (
              <div className="flex flex-wrap gap-1.5">
                {q.options.map(o => {
                  const on = chosen.includes(o);
                  return (
                    <Button key={o} variant="ghost" size="sm" isDisabled={!answering} className={chip(on)}
                      onPress={() => setPicked(p => ({
                        ...p,
                        [q.id]: on ? chosen.filter(x => x !== o) : q.multiple ? [...chosen, o] : [o],
                      }))}>
                      {o}
                    </Button>
                  );
                })}
              </div>
            )}
            {q.allowCustom !== false && (
              <Input aria-label={q.question} value={custom[q.id] ?? ''} disabled={!answering} placeholder="或者自己填写…"
                onChange={e => setCustom(p => ({ ...p, [q.id]: e.target.value }))} className="w-full px-3 text-xs" />
            )}
          </div>
        );
      })}
      {answering && (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" className="text-xs"
            onPress={() => addResult({ answers: questions.map(q => ({ question: q.question, answer: '' })) })}>
            跳过
          </Button>
          <Button variant="primary" size="sm" className="text-xs" onPress={() => addResult({ answers: answers() })}>提交</Button>
        </div>
      )}
    </div>
  );
}
