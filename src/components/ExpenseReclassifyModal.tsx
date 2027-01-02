'use client';

import { Button, Checkbox, Chip, ToggleButton } from '@heroui/react';
import { ArrowRight, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Segments } from '@/components/ui/ChoiceGroup';
import { Modal } from '@/components/ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import {
  type ClassificationResult,
  classifyExistingExpenses,
  LOW_CONFIDENCE_THRESHOLD,
  sanitizeBillDescription,
} from '@/services/billClassification';
import { unit } from '@/types/currency';
import { type ExpenseCategoryUpdate, MAX_IMPORT_ROWS } from '@/types/expenseImport';
import type { ExpenseCategory, TripExpense, TripPlan } from '@/types/trip';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_META, formatMoney } from '@/utils/expense';

type Scope = 'other' | 'imported' | 'all';

interface ExpenseReclassifyModalProps {
  trip: TripPlan;
  onClose: () => void;
  onApply: (updates: ExpenseCategoryUpdate[]) => Promise<boolean>;
}

export default function ExpenseReclassifyModal({ trip, onClose, onApply }: ExpenseReclassifyModalProps) {
  const expenses = trip.expenses ?? [];
  const placeNames = useMemo(() => new Map(trip.places.map(p => [p.id, p.name])), [trip.places]);
  const describe = (expense: TripExpense) =>
    expense.note?.trim() || (expense.placeId ? placeNames.get(expense.placeId) : '') || '';
  const classifiable = (expense: TripExpense) => sanitizeBillDescription(describe(expense)).length > 0;

  const scopes = useMemo(() => ({
    other: expenses.filter(e => e.category === 'other' && classifiable(e)),
    imported: expenses.filter(e => e.id.startsWith('imp_') && classifiable(e)),
    all: expenses.filter(classifiable),
  // biome-ignore lint/correctness/useExhaustiveDependencies: describe/classifiable derive from expenses and placeNames
  }), [expenses, placeNames]);

  const showImported = scopes.imported.length > 0 && scopes.imported.length !== scopes.all.length;
  const [scope, setScope] = useState<Scope>(() => (scopes.other.length > 0 ? 'other' : 'all'));
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [applying, setApplying] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState<Map<string, ClassificationResult>>(() => new Map());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [overrides, setOverrides] = useState<Record<string, ExpenseCategory>>({});
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const resetResults = () => {
    controller.current?.abort();
    controller.current = null;
    setClassifying(false);
    setResults(new Map());
    setSelectedIds(new Set());
    setOverrides({});
    setStatus('');
    setError('');
  };

  const targets = scopes[scope];
  const expenseById = useMemo(() => new Map(expenses.map(e => [e.id, e])), [expenses]);
  const proposals = useMemo(() => Array.from(results.entries()).flatMap(([id, result]) => {
    const expense = expenseById.get(id);
    if (!expense) return [];
    const targetCategory = overrides[id] ?? result.category;
    const isLowConfidence = typeof result.confidence === 'number' && result.confidence < LOW_CONFIDENCE_THRESHOLD;
    return [{ id, expense, result, targetCategory, isLowConfidence }];
  }), [results, expenseById, overrides]);

  const activeProposals = proposals.filter(item => item.targetCategory !== item.expense.category);
  const selectedUpdates: ExpenseCategoryUpdate[] = activeProposals
    .filter(item => selectedIds.has(item.id))
    .map(item => ({ id: item.id, category: item.targetCategory }));
  const allSelected = activeProposals.length > 0 && activeProposals.every(item => selectedIds.has(item.id));
  const busy = classifying || applying;

  const runClassify = async () => {
    if (busy || !targets.length) return;
    controller.current?.abort();
    controller.current = new AbortController();
    const { signal } = controller.current;
    setClassifying(true);
    setError('');
    setStatus(`Jev 正在分析 ${targets.length} 笔账单…`);
    setResults(new Map());
    setSelectedIds(new Set());
    setOverrides({});
    try {
      const next = await classifyExistingExpenses(targets, signal, {
        includeDowngradeToOther: allowDowngrade,
        placeNames,
      });
      if (signal.aborted) return;
      if (!next.size) {
        setStatus(`Jev 已核对 ${targets.length} 笔账单，当前分类无需调整。`);
        return;
      }
      const checked = new Set<string>();
      let lowCount = 0;
      for (const [id, item] of next) {
        if (typeof item.confidence === 'number' && item.confidence < LOW_CONFIDENCE_THRESHOLD) {
          lowCount++;
        } else {
          checked.add(id);
        }
      }
      setResults(next);
      setSelectedIds(checked);
      setStatus(lowCount > 0
        ? `Jev 建议调整 ${next.size} 笔（已默认勾选 ${checked.size} 笔，${lowCount} 笔低置信度待核对）。`
        : `Jev 建议调整 ${next.size} 笔，核对后点击应用。`);
    } catch (e) {
      if (!signal.aborted) {
        setStatus('');
        setError(e instanceof Error ? e.message : 'Jev 分类失败，请稍后重试');
      }
    } finally {
      if (!signal.aborted) setClassifying(false);
    }
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(activeProposals.map(item => item.id)));
  };

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const applyChanges = async () => {
    if (busy || !selectedUpdates.length) return;
    setApplying(true);
    setError('');
    try {
      for (let i = 0; i < selectedUpdates.length; i += MAX_IMPORT_ROWS) {
        const chunk = selectedUpdates.slice(i, i + MAX_IMPORT_ROWS);
        const ok = await onApply(chunk);
        if (!ok) {
          setError(i > 0
            ? `已更新前 ${i} 笔，剩余变更未能保存，请刷新行程后核对`
            : '未能保存分类变更，请刷新行程后重试');
          return;
        }
      }
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal title="Jev 重新分类账单" locked={applying} onDismiss={onClose} hideGrabber
      className="text-xs text-ink-secondary tabular-nums sm:max-w-3xl! sm:w-[92vw]! max-sm:h-dvh! max-sm:max-h-dvh! max-sm:rounded-none!">
      <Modal.Header
        title="Jev 重新分类账单"
        icon={<Sparkles className="size-5 text-accent" />}
        subtitle="核对建议后才会更新行程账本，不影响金额、币种和分摊"
        onClose={onClose}
        closeDisabled={applying}
      />
      <Modal.Body className="px-4 sm:px-6 py-4 space-y-4">
        <div className="space-y-3 rounded-2xl bg-surface-secondary p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segments label="分类范围" value={scope} onChange={next => { setScope(next); resetResults(); }}>
              <ToggleButton id="other">仅「其他」 {scopes.other.length}</ToggleButton>
              {showImported && <ToggleButton id="imported">仅导入账单 {scopes.imported.length}</ToggleButton>}
              <ToggleButton id="all">全部账单 {scopes.all.length}</ToggleButton>
            </Segments>
            <Button type="button" variant="primary" size="sm" isDisabled={busy || !targets.length}
              onPress={() => void runClassify()}>
              <Sparkles className="size-3.5" />
              {classifying ? '分类中…' : `一键用 Jev 分类（${targets.length} 笔）`}
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Checkbox isSelected={allowDowngrade} isDisabled={applying}
              onChange={checked => { setAllowDowngrade(checked); resetResults(); }}>
              <Checkbox.Content>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                <span className="text-xs text-ink-secondary">允许将已有分类改回「其他」</span>
              </Checkbox.Content>
            </Checkbox>
            {targets.length === 0 && (
              <span className="text-muted">当前范围没有可用于分类的备注或地点名</span>
            )}
          </div>
          <p className="flex gap-2 leading-5 text-muted">
            <ShieldCheck className="size-4 shrink-0 mt-0.5" />
            <span>仅发送去除了链接、邮箱和 6 位以上数字后的备注文字（无备注时回退关联地点名）给管理员配置的 Jev 服务，不发送金额、日期或单号。</span>
          </p>
        </div>

        {status && <p role="status" className="text-muted">{status}</p>}
        {error && <p role="alert" className="text-danger">{error}</p>}

        {proposals.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">建议变更（{activeProposals.length} 笔待更新）</span>
              <Button type="button" size="sm" variant="ghost" className="text-accent"
                isDisabled={busy || !activeProposals.length} onPress={toggleAll}>
                {allSelected ? '取消全选' : `全选 ${activeProposals.length} 笔`}
              </Button>
            </div>
            <div className="divide-y divide-separator rounded-2xl border border-separator bg-surface">
              {proposals.map(({ id, expense, result, targetCategory, isLowConfidence }) => {
                const label = describe(expense) || '无备注';
                const unchanged = targetCategory === expense.category;
                const currency = expense.fx?.currency ?? 'CNY';
                return (
                  <div key={id} className="flex items-start gap-2.5 p-3">
                    <Checkbox className="shrink-0 mt-1" aria-label={`应用分类变更：${label}`}
                      isSelected={!unchanged && selectedIds.has(id)} isDisabled={busy || unchanged}
                      onChange={checked => toggleOne(id, checked)}>
                      <Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control></Checkbox.Content>
                    </Checkbox>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span className="font-semibold text-foreground wrap-anywhere">{label}</span>
                        <strong className="shrink-0 text-foreground">{unit(currency)}{formatMoney(expense.amount)}</strong>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-muted">
                        <span>{expense.date} {expense.time}</span>
                        <span className="inline-flex items-center gap-1">
                          <span>{EXPENSE_CATEGORY_META[expense.category].label}</span>
                          <ArrowRight className="size-3" aria-hidden="true" />
                        </span>
                        <TripSelect aria-label={`${label}的新分类`} className="w-28" value={targetCategory}
                          disabled={busy}
                          onValueChange={value => {
                            const nextCat = value as ExpenseCategory;
                            setOverrides(prev => ({ ...prev, [id]: nextCat }));
                            if (nextCat === expense.category) toggleOne(id, false);
                            else if (!selectedIds.has(id) && !isLowConfidence) toggleOne(id, true);
                          }}>
                          {EXPENSE_CATEGORIES.map(c => <Option key={c.id} value={c.id}>{c.label}</Option>)}
                        </TripSelect>
                        {typeof result.confidence === 'number' && (
                          isLowConfidence ? (
                            <Chip size="sm" className="h-auto rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning-soft-foreground">
                              低置信度 {Math.round(result.confidence * 100)}% · 请核对
                            </Chip>
                          ) : (
                            <span className="text-[11px] text-muted">
                              置信度 {Math.round(result.confidence * 100)}%
                            </span>
                          )
                        )}
                        {unchanged && <span className="text-[11px] text-muted">与原分类相同</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        <div className="flex items-center justify-between gap-2">
          <p className="text-muted">
            {proposals.length > 0
              ? `已选 ${selectedUpdates.length} / ${activeProposals.length} 笔变更`
              : '选择范围后点击「一键用 Jev 分类」'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="secondary" size="sm" isDisabled={applying} onPress={onClose}>
              取消
            </Button>
            {proposals.length > 0 && (
              <Button type="button" variant="primary" size="sm" isDisabled={busy || !selectedUpdates.length}
                onPress={() => void applyChanges()}>
                {applying ? '保存中…' : `应用 ${selectedUpdates.length} 笔分类`}
              </Button>
            )}
          </div>
        </div>
      </Modal.Footer>
    </Modal>
  );
}
