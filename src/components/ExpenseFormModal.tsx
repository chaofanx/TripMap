import { CurrencySelect } from './CurrencySelect';
import { loadRates } from '@/services/expenseService';
import { unit, type Currency, type Exchange, type Rates } from '@/types/currency';
import { converted, exchangeRate } from '@/utils/ledger';
import { Button, Input, Surface } from '@heroui/react';
import { Modal } from './ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ScanLine,
  CalendarDays,
  Clock,
  MapPin,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { ExpenseCategoryIcon } from '@/components/icons/TripIcons';
import type {
  ExpenseCategory,
  ExpenseSplitEntry,
  ExpenseSplitMode,
  PlaceItem,
  TripDay,
  TripExpense,
  TripTraveler,
} from '@/types/trip';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_META,
  getNowTimeStr,
  getTodayDateStr,
  getYesterdayDateStr,
  OTHER_EXPENSE_EMOJIS,
  roundMoney,
  SPLIT_MODE_LABELS,
  type ExpensePrefill,
} from '@/utils/expense';
import { splitAmountByShares, splitAmountEqually, toCents } from '@/utils/expenseSplit';
import { parseExpenseReceipt } from '../services/llmService';
import { compressImageForLlm } from '../utils/imageCompress';

const chipActive = 'border-transparent bg-[#16181d] text-white hover:bg-[#16181d]/90';

interface SplitDraft {
  payer?: string;
  mode: ExpenseSplitMode;
  participants?: string[];
  exact: Record<string, string>;
  shares: Record<string, string>;
  beneficiary?: string;
}

function initialSplit(expense: TripExpense | null): SplitDraft {
  const mode = expense?.splitMode ?? 'equal';
  const entries = expense?.splits ?? [];
  const beneficiary = mode === 'personal' ? entries[0]?.travelerId : undefined;
  return {
    payer: expense ? expense.paidBy ?? '' : undefined,
    mode,
    participants: mode === 'equal' && entries.length
      ? entries.map((s) => s.travelerId)
      : undefined,
    exact: mode === 'exact'
      ? Object.fromEntries(entries.map((s) => [s.travelerId, String(s.amount)]))
      : {},
    shares: mode === 'shares'
      ? Object.fromEntries(entries.map((s) => [s.travelerId, String(s.share ?? 1)]))
      : {},
    beneficiary: beneficiary === expense?.paidBy ? undefined : beneficiary,
  };
}

function getAllocation(
  draft: SplitDraft,
  travelers: TripTraveler[],
  expense: TripExpense | null,
  amount: number,
  prefix: string,
  currentUserId?: string
) {
  const defaultPayerId =
    (currentUserId ? travelers.find((t) => t.userId === currentUserId)?.id : undefined) ??
    travelers[0]?.id ??
    '';
  const paidBy = travelers.length ? draft.payer ?? defaultPayerId : '';
  const beneficiary = draft.beneficiary || paidBy;
  const participants = draft.participants ?? travelers.map((t) => t.id);
  // Preserve references to former members when editing historical bills.
  const members = [...travelers];
  for (const id of [expense?.paidBy, ...(expense?.splits ?? []).map((s) => s.travelerId)]) {
    if (id && !members.some((t) => t.id === id)) {
      members.push({ id, name: '已移除成员', color: '#94A3B8' });
    }
  }
  const shareValue = (id: string) => draft.shares[id] ??
    (expense?.splitMode === 'shares' && expense.splits?.length ? '0' : '1');
  let splits: ExpenseSplitEntry[] = [];
  let error = '';
  if (paidBy) {
    switch (draft.mode) {
      case 'equal':
        splits = splitAmountEqually(amount, participants);
        if (!splits.length) error = '请至少选择一位分摊人';
        break;
      case 'exact': {
        splits = members.map(({ id }) => ({
          travelerId: id,
          amount: roundMoney(Number(draft.exact[id] || 0)),
        })).filter((s) => s.amount > 0);
        const diff = toCents(amount) - splits.reduce((sum, s) => sum + toCents(s.amount), 0);
        if (diff) error = `${diff > 0 ? '剩余未分配' : '超出'} ${prefix}${(Math.abs(diff) / 100).toFixed(2)}`;
        break;
      }
      case 'shares': {
        const weights = members.map(({ id }) => ({
          travelerId: id, share: Number(shareValue(id)),
        }));
        splits = splitAmountByShares(amount, weights);
        if (!splits.length) error = '请至少为一人分配份数';
        break;
      }
      case 'personal':
        splits = [{ travelerId: beneficiary, amount }];
        break;
    }
  }
  return { prefix, members, paidBy, beneficiary, participants, splits, error, shareValue };
}

function SplitFields({ draft, allocation, onChange, legacy, currentUserId }: {
  draft: SplitDraft;
  allocation: ReturnType<typeof getAllocation>;
  onChange: (patch: Partial<SplitDraft>) => void;
  legacy: boolean;
  currentUserId?: string;
}) {
  const { prefix, members, paidBy, beneficiary, participants, splits, error, shareValue } = allocation;
  const { mode } = draft;
  const preview = new Map(splits.map((s) => [s.travelerId, s.amount]));
  const updateShare = (id: string, value: string) =>
    onChange({ shares: { ...draft.shares, [id]: value } });

  return (
    <section className="space-y-2.5 rounded-xl bg-surface-secondary p-3 text-xs text-[#363b45]">
      <h2 className="font-semibold">付款人与分摊</h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[#5f6672]">付款人</span>
        {legacy && (
          <Button type="button" aria-pressed={!paidBy} variant="secondary" size="sm"
            className={!paidBy ? chipActive : undefined}
            onPress={() => onChange({ payer: '' })}>不指定</Button>
        )}
        {members.map(({ id, name, color, userId }) => (
          <Button key={id} type="button" aria-pressed={paidBy === id}
            variant="secondary" size="sm" className={paidBy === id ? chipActive : undefined}
            onPress={() => onChange({ payer: id })}>
            <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
            <span className="max-w-28 truncate">{name}</span>
            {currentUserId && userId === currentUserId && (
              <span className="text-[10px] opacity-80">我</span>
            )}
          </Button>
        ))}
      </div>
      {!paidBy ? (
        <p className="text-[11px] text-[#5f6672]">未指定付款人的账单不计入智能分账。</p>
      ) : (
        <>
          <fieldset className="tripmap-seg-track grid grid-cols-2 min-[420px]:grid-cols-4 gap-0.5 text-[11px]">
            <legend className="sr-only">分摊方式</legend>
            {(Object.keys(SPLIT_MODE_LABELS) as ExpenseSplitMode[]).map((value) => (
              <Button type="button" key={value} aria-pressed={mode === value}
                variant="ghost" size="sm"
                className={`h-7 w-full min-w-0 rounded-[9px] px-2 text-[11px] ${mode === value ? 'tripmap-seg-active' : 'font-medium text-[#5f6672] hover:text-[#16181d]'}`}
                onPress={() => onChange({ mode: value })}>
                {SPLIT_MODE_LABELS[value]}
              </Button>
            ))}
          </fieldset>
          {mode === 'equal' || mode === 'personal' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#5f6672]">{mode === 'equal' ? '参与人' : '受益人'}</span>
              {members.map(({ id, name }) => {
                const selected = mode === 'equal' ? participants.includes(id) : beneficiary === id;
                return (
                  <Button type="button" key={id} aria-pressed={selected} variant="secondary" size="sm"
                    className={selected ? chipActive : undefined}
                    onPress={() => onChange(mode === 'personal'
                      ? { beneficiary: id === paidBy ? undefined : id }
                      : { participants: selected ? participants.filter((p) => p !== id) : [...participants, id] })}>
                    <span className="max-w-28 truncate">{name}</span>
                    {selected && <span className="tabular-nums">{prefix}{preview.get(id)?.toFixed(2)}</span>}
                  </Button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1.5">
              {members.map(({ id, name }) => {
                const share = shareValue(id);
                const stepButton = (delta: number) => (
                  <Button variant="secondary" size="sm" type="button" className="size-7"
                    aria-label={`${delta > 0 ? '增加' : '减少'}${name}的份数`}
                    onPress={() => updateShare(id, String(Math.min(100000, Math.max(0, Number(share) + delta))))}>
                    {delta > 0 ? '+' : '−'}
                  </Button>
                );
                return (
                  <div key={id} className="flex items-center gap-1.5 tabular-nums">
                    <span className="flex-1 truncate">{name}</span>
                    {mode === 'exact' ? (
                      <>
                        {prefix}
                        <Input type="number" inputMode="decimal" min={0} step="0.01"
                          aria-label={`${name}的分摊金额`} placeholder="0.00"
                          value={draft.exact[id] ?? ''}
                          onChange={(e) => onChange({ exact: { ...draft.exact, [id]: e.target.value } })}
                          className="w-28 px-2 text-right" />
                      </>
                    ) : (
                      <>
                        {stepButton(-1)}
                        <Input type="number" inputMode="decimal" min={0} max={100000} step="any"
                          aria-label={`${name}的份数`} value={share}
                          onChange={(e) => updateShare(id, e.target.value)}
                          className="w-16 px-1 text-center" />
                        {stepButton(1)}
                        <span className="min-w-16 text-right">{prefix}{(preview.get(id) ?? 0).toFixed(2)}</span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <p aria-live="polite" className={error ? 'text-danger' : 'text-emerald-700'}>
            {error || (mode === 'exact' && '金额已分配完毕')}
          </p>
        </>
      )}
    </section>
  );
}


export interface ExpenseFormModalProps {
  exchange?: Exchange;
  llmConfigured?: boolean;
  isOpen: boolean;
  expense: TripExpense | null;
  prefill?: ExpensePrefill | null;
  days: TripDay[];
  places: PlaceItem[];
  travelers?: TripTraveler[];
  currentUserId?: string;
  onClose: () => void;
  onCommit: (expense: TripExpense | null) => Promise<void>;
}

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  llmConfigured,
  exchange,
  expense,
  prefill,
  days,
  places,
  travelers = [],
  currentUserId,
  onClose,
  onCommit,
}) => {
  const titleId = useId();
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  const settlement = exchange?.currency ?? 'CNY';
  const [currency, setCurrency] = useState<Currency>('CNY');
  const [rates, setRates] = useState<Rates>();
  const [rateError, setRateError] = useState(false);
  const [amountText, setAmountText] = useState('');
  const [settledText, setSettledText] = useState('');
  const [preserveForeignLock, setPreserveForeignLock] = useState(false);
  const amountNumeric = Number.parseFloat(amountText);
  const settledNumeric = Number.parseFloat(settledText);
  const hasSettledInput = settledText.trim().length > 0;
  const originalRate = expense?.fx?.currency === currency ? expense.fx.rate : undefined;
  const rawQuote = exchange?.rates[currency] ?? originalRate ?? rates?.rates[currency];
  const impliedCnyRate =
    settlement === 'CNY' &&
    Number.isFinite(amountNumeric) && amountNumeric > 0 &&
    Number.isFinite(settledNumeric) && settledNumeric > 0
      ? amountNumeric / settledNumeric
      : undefined;
  const effectiveQuote = rawQuote ?? impliedCnyRate;
  const quote =
    effectiveQuote !== undefined && effectiveQuote >= 0.000001 && effectiveQuote <= 1_000_000
      ? effectiveQuote
      : undefined;
  const needsRate = currency !== 'CNY' && !quote;
  const fx = currency !== 'CNY' && quote ? { currency, rate: quote } : undefined;
  const rate = exchangeRate(exchange, fx);
  useEffect(() => {
    if (!needsRate || rateError || !isOpen) return;
    let cancelled = false;
    loadRates().then(value => {
      if (!cancelled) setRates(value);
    }).catch(() => {
      if (!cancelled) setRateError(true);
    });
    return () => { cancelled = true; };
  }, [needsRate, rateError, isOpen]);

  const [split, setSplit] = useState(() => initialSplit(expense));
  const allocation = getAllocation(
    split,
    travelers,
    expense,
    roundMoney(Number(amountText) || 0),
    unit(currency),
    currentUserId
  );
  const [category, setCategory] = useState<ExpenseCategory>('food');
  const [customIcon, setCustomIcon] = useState('');
  const [date, setDate] = useState(getTodayDateStr);
  const [time, setTime] = useState(getNowTimeStr);
  const [dayId, setDayId] = useState('');
  const [placeId, setPlaceId] = useState('');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft] = useState(() => ({
    id: `exp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  }));

  const isEditing = Boolean(expense);
  const todayStr = getTodayDateStr();
  const yesterdayStr = getYesterdayDateStr();
  const firstTripDate = days.find((d) => d.date)?.date || '';

  // Initialize form whenever modal opens or target expense changes
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setConfirmingDelete(false);
    setSplit(initialSplit(expense));
    setCurrency(expense || prefill?.amount ? expense?.fx?.currency ?? 'CNY' : settlement);
    if (expense?.settled) {
      if (expense.settled.currency === settlement) {
        setSettledText(String(expense.settled.amount));
        setPreserveForeignLock(false);
      } else {
        setSettledText('');
        setPreserveForeignLock(true);
      }
    } else {
      setSettledText('');
      setPreserveForeignLock(false);
    }
    setRateError(false);

    if (expense) {
      setAmountText(String(expense.amount));
      setCategory(expense.category);
      setCustomIcon(expense.category === 'other' ? expense.customIcon || '' : '');
      setDate(expense.date || getTodayDateStr());
      setTime(expense.time || getNowTimeStr());
      setDayId(expense.dayId || '');
      setPlaceId(expense.placeId || '');
      setNote(expense.note || '');
    } else {
      const initDate = prefill?.date || getTodayDateStr();
      const matchedDay =
        prefill?.dayId ||
        days.find((d) => d.date && d.date === initDate)?.id ||
        '';
      setAmountText(
        prefill?.amount && prefill.amount > 0 ? String(prefill.amount) : ''
      );
      setCategory(prefill?.category || 'food');
      setCustomIcon(prefill?.customIcon || '');
      setDate(initDate);
      setTime(prefill?.time || getNowTimeStr());
      setDayId(matchedDay);
      setPlaceId(prefill?.placeId || '');
      setNote(prefill?.note || '');
    }
  }, [isOpen, expense, prefill, days, settlement]);

  useEffect(() => {
    if (!isOpen || expense) return;
    const frame = requestAnimationFrame(() => amountInputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [isOpen, expense]);

  const handleAmountChange = (raw: string) => {
    // Allow digits and a single decimal point with up to 2 fractional digits
    const cleaned = raw.replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length > 2) return;
    if (parts[1] && parts[1].length > 2) return;
    setAmountText(cleaned);
    if (errorMsg) setErrorMsg('');
  };

  const handleSettledChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length > 2) return;
    if (parts[1] && parts[1].length > 2) return;
    setSettledText(cleaned);
    setPreserveForeignLock(false);
    if (errorMsg) setErrorMsg('');
  };

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    // Auto-match TripDay when selected date equals a day's date
    const matched = days.find((d) => d.date && d.date === nextDate);
    if (matched) {
      setDayId(matched.id);
    }
  };

  const handleDaySelect = (nextDayId: string) => {
    setDayId(nextDayId);
    const selectedDay = days.find((d) => d.id === nextDayId);
    if (selectedDay?.date) {
      setDate(selectedDay.date);
    }
  };

  const receiptInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const readReceipt = async (file: File) => {
    if (reading || saving) return;
    setReading(true);
    setErrorMsg('');
    try {
      const imageDataUrl = await compressImageForLlm(file);
      const fields = await parseExpenseReceipt({ imageDataUrl });
      if (!Object.values(fields).some(Boolean)) setErrorMsg('未识别到付款信息，请换一张清晰的截图。');
      if (fields.amount) {
        setAmountText(String(fields.amount));
        if (fields.currency) setCurrency(fields.currency);
        else setErrorMsg('未识别币种，请核对支出币种后再保存。');
      }
      if (fields.category) setCategory(fields.category);
      if (fields.date) {
        setDate(fields.date);
        setDayId(days.find(day => day.date === fields.date)?.id ?? '');
      }
      if (fields.time) setTime(fields.time);
      if (fields.note) setNote(fields.note);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : '识别失败，请重试。');
    } finally {
      setReading(false);
    }
  };

  const commit = async (next: TripExpense | null) => {
    if (saving || reading) return;
    setSaving(true);
    setErrorMsg('');
    try {
      await onCommit(next);
      onClose();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : '账目保存失败，请重试。');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number.parseFloat(amountText);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      setErrorMsg('请输入大于 0 的有效金额');
      amountInputRef.current?.focus();
      return;
    }
    if (numeric > 9_999_999) {
      setErrorMsg(`单笔金额不能超过 9,999,999 ${currency}`);
      amountInputRef.current?.focus();
      return;
    }

    let settled: TripExpense['settled'];
    if (currency !== settlement) {
      if (hasSettledInput) {
        if (!Number.isFinite(settledNumeric) || settledNumeric <= 0) {
          setErrorMsg(`实际结算金额需大于 0`);
          return;
        }
        if (settledNumeric > 9_999_999) {
          setErrorMsg(`实际结算金额不能超过 9,999,999 ${settlement}`);
          return;
        }
        settled = { currency: settlement, amount: roundMoney(settledNumeric) };
      } else if (preserveForeignLock && expense?.settled) {
        settled = expense.settled;
      }
    }

    if (allocation.error || needsRate) return;
    const saved: TripExpense = {
      id: expense?.id || draft.id,
      category,
      customIcon: category === 'other' && customIcon ? customIcon : undefined,
      amount: roundMoney(numeric),
      fx,
      ...(settled ? { settled } : {}),
      ...(allocation.paidBy && {
        paidBy: allocation.paidBy,
        splitMode: split.mode,
        splits: allocation.splits,
      }),
      date: date || getTodayDateStr(),
      time: time || getNowTimeStr(),
      dayId: dayId || undefined,
      placeId: placeId || undefined,
      bookingId: expense?.bookingId || prefill?.bookingId || undefined,
      note: note.trim() || undefined,
      createdAt: expense?.createdAt || draft.createdAt,
    };

    void commit(saved);
  };

  if (!isOpen) return null;
  const activeCatMeta = EXPENSE_CATEGORY_META[category];

  return (
    <Modal onPaste={event => {
      if (!llmConfigured) return;
      const file = Array.from(event.clipboardData.files).find(f => f.type.startsWith('image/'));
      if (!file) return;
      event.preventDefault();
      void readReceipt(file);
    }} title={expense ? "编辑支出" : "新增支出"} onDismiss={onClose} locked={saving} closeOnBackdrop className="max-w-md">
      <div className="w-full">
        <Surface
          variant="transparent"
          className="rounded-3xl max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 w-full overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)] max-sm:max-h-[92dvh]"
        >
          {/* Mobile sheet handle */}
          <div className="sm:hidden pt-2.5 flex justify-center shrink-0">
            <div className="w-10 h-1 rounded-full bg-slate-400/50" />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-900/[0.08] shrink-0">
            <div className="flex items-center gap-2.5">
              <span
                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: activeCatMeta.softBg,
                  color: activeCatMeta.color,
                }}
              >
                <ExpenseCategoryIcon
                  category={category}
                  customIcon={customIcon}
                  className="w-4 h-4"
                />
              </span>
              <div>
                <h1
                  id={titleId}
                  className="text-base font-semibold text-[#16181d] leading-tight"
                >
                  {isEditing ? '编辑账单' : '记一笔'}
                </h1>
                <p className="text-[11px] text-[#5f6672]">
                  按 {settlement} 结算 · 分摊金额按支出币种填写
                </p>
              </div>
            </div>

            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={onClose}
              isDisabled={saving}
              aria-label="关闭记账窗口"
              className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-surface-secondary min-w-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          {/* Form Body */}
          <form
            onSubmit={handleSubmit}
            className="flex flex-col flex-1 min-h-0"
          >
            <div inert={saving || reading} className="p-5 space-y-4 overflow-y-auto flex-1">
              {llmConfigured && (
                <div className="flex items-center gap-2 rounded-xl bg-surface-secondary p-2">
                  <input hidden type="file" ref={receiptInput} accept="image/*" onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) void readReceipt(file);
                    event.target.value = '';
                  }} />
                  <Button type="button" size="sm" variant="secondary" className="text-accent-soft-foreground"
                    onPress={() => receiptInput.current?.click()}>
                    <ScanLine size={16} />{reading ? '识别中…' : '识图填单'}
                  </Button>
                  <span className="text-xs text-[#5f6672]">选图或粘贴小票交给 AI 识别，核对后保存</span>
                </div>
              )}
              {/* Amount Input */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-amount`}
                  className="block text-xs font-semibold text-[#363b45]"
                >
                  支出金额
                </label>
                <div className="flex items-center gap-2 px-3 py-2.5 sm:px-3.5 sm:py-2.5 rounded-xl bg-field border border-[var(--field-border)] shadow-field focus-within:bg-white focus-within:border-accent/50 focus-within:ring-3 focus-within:ring-accent/15 transition">
                  <CurrencySelect compact label="支出币种" value={currency} onChange={code => {
                    setCurrency(code);
                    setRateError(false);
                  }} />
                  <span className="h-6 w-px bg-slate-900/10 shrink-0" aria-hidden="true" />
                  <Input
                    id={`${titleId}-amount`}
                    ref={amountInputRef}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={amountText}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    className="min-w-0 flex-1 border-0 bg-transparent shadow-none ring-0 p-0 rounded-none outline-none focus:outline-none hover:bg-transparent data-[hovered=true]:bg-transparent data-[focused=true]:bg-transparent data-[focused=true]:shadow-none data-[focused=true]:ring-0 text-2xl font-bold tracking-tight tabular-nums"
                  />
                </div>
                {currency !== settlement && (
                  <div className="space-y-2 rounded-xl bg-surface-secondary p-3 text-xs text-[#5f6672]">
                    <div aria-live="polite">
                      {needsRate ? rateError ? (
                        <Button size="sm" type="button" variant="secondary" onPress={() => setRateError(false)}>
                          获取汇率失败，点击重试
                        </Button>
                      ) : '正在获取参考汇率…' : (
                        <>参考汇率：1 {currency} ≈ {Number(rate.toPrecision(6))} {settlement} · 约 {unit(settlement)}{converted(Number(amountText) || 0, rate).toFixed(2)}</>
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor={`${titleId}-settled`} className="font-semibold text-[#363b45]">
                          实际结算金额（{settlement}，选填）
                        </label>
                        {hasSettledInput && (
                          <Button variant="ghost" size="sm" type="button"
                            className="h-auto px-1.5 py-0.5 text-[11px] text-[#5f6672] hover:text-[#16181d]"
                            onPress={() => setSettledText('')}>
                            清除
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 border border-transparent focus-within:border-accent/50 focus-within:ring-3 focus-within:ring-accent/15 transition">
                        <span className="text-xs font-semibold text-[#5f6672] select-none shrink-0">
                          {unit(settlement).trim()}
                        </span>
                        <Input
                          id={`${titleId}-settled`}
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder={needsRate ? '可直接填银行实际扣款金额' : `留空按参考汇率 ≈ ${converted(Number(amountText) || 0, rate).toFixed(2)}`}
                          value={settledText}
                          onChange={(e) => handleSettledChange(e.target.value)}
                          className="min-w-0 flex-1 border-0 bg-transparent shadow-none ring-0 p-0 rounded-none outline-none focus:outline-none hover:bg-transparent data-[hovered=true]:bg-transparent data-[focused=true]:bg-transparent data-[focused=true]:shadow-none data-[focused=true]:ring-0 text-sm font-semibold tabular-nums"
                        />
                      </div>
                      {hasSettledInput && Number.isFinite(settledNumeric) && settledNumeric > 0 && (
                        <p className="text-[11px] text-accent-soft-foreground">
                          已锁定按 {unit(settlement)}{roundMoney(settledNumeric).toFixed(2)} 入账
                          {Number.isFinite(amountNumeric) && amountNumeric > 0
                            ? `（折算 1 ${currency} ≈ ${Number((settledNumeric / amountNumeric).toPrecision(6))} ${settlement}）`
                            : ''}
                          ，刷新汇率不变。
                        </p>
                      )}
                      {!hasSettledInput && preserveForeignLock && expense?.settled && (
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-accent-soft-foreground">
                          <span>
                            当前保留原实付锁定 {unit(expense.settled.currency)}{expense.settled.amount.toFixed(2)}；填写将改按 {settlement} 锁定
                          </span>
                          <Button variant="ghost" size="sm" type="button"
                            className="h-auto px-1.5 py-0.5 text-[11px] text-danger"
                            onPress={() => setPreserveForeignLock(false)}>
                            解除锁定
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Category Grid */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-[#363b45]">
                  消费分类
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {EXPENSE_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    return (
                      <Button variant="ghost" size="sm"
                        key={cat.id}
                        aria-pressed={selected}
                        type="button"
                        onPress={() => {
                          setCategory(cat.id);
                          if (cat.id !== 'other') {
                            setCustomIcon('');
                          }
                        }}
                        className={`w-full h-auto min-w-0 flex flex-col items-center justify-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                          selected
                            ? ''
                            : 'bg-surface-secondary border-transparent text-[#5f6672] hover:bg-surface-tertiary'
                        }`}
                        style={
                          selected
                            ? {
                                backgroundColor: cat.softBg,
                                borderColor: `${cat.color}66`,
                                color: cat.softText,
                              }
                            : undefined
                        }
                      >
                        <span
                          className="w-7 h-7 shrink-0 rounded-xl flex items-center justify-center"
                          style={{
                            backgroundColor: selected
                              ? cat.color
                              : '#ffffff',
                            color: selected ? '#ffffff' : cat.color,
                          }}
                        >
                          <ExpenseCategoryIcon
                            category={cat.id}
                            customIcon={
                              cat.id === 'other' && selected
                                ? customIcon
                                : undefined
                            }
                            className="w-4 h-4"
                          />
                        </span>
                        <span>{cat.label}</span>
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Emoji Picker for 'other' category */}
              {category === 'other' && (
                <div className="space-y-1.5 bg-surface-secondary rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] text-[#5f6672] font-medium">
                    <span>可选自定义图标（仅「其他」分类）</span>
                    {customIcon && (
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setCustomIcon('')}
                        className="text-[#9aa1ad] hover:text-[#363b45]"
                      >
                        恢复默认
                      </Button>
                    )}
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {OTHER_EXPENSE_EMOJIS.map((emoji) => {
                      const active = customIcon === emoji;
                      return (
                        <Button variant="ghost"
                          key={emoji}
                          type="button"
                          onPress={() => setCustomIcon(active ? '' : emoji)}
                          className={`w-full min-w-0 h-8 px-0 rounded-xl text-base flex items-center justify-center transition cursor-pointer ${
                            active
                              ? 'bg-white shadow-xs ring-1 ring-accent/40'
                              : 'hover:bg-white'
                          }`}
                        >
                          {emoji}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}

              {travelers.length > 0 && (
                <SplitFields
                  draft={split}
                  allocation={allocation}
                  legacy={Boolean(expense && !expense.paidBy)}
                  currentUserId={currentUserId}
                  onChange={(patch) => setSplit((prev) => ({ ...prev, ...patch }))}
                />
              )}

              {/* Date & Time */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#363b45]">
                  日期与时间
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    onPress={() => handleDateChange(todayStr)}
                    variant="secondary" size="sm" className={`text-xs ${date === todayStr ? chipActive : ''}`}
                  >
                    今天
                  </Button>
                  <Button
                    type="button"
                    onPress={() => handleDateChange(yesterdayStr)}
                    variant="secondary" size="sm" className={`text-xs ${date === yesterdayStr ? chipActive : ''}`}
                  >
                    昨天
                  </Button>
                  {firstTripDate &&
                    firstTripDate !== todayStr &&
                    firstTripDate !== yesterdayStr && (
                      <Button
                        type="button"
                        onPress={() => handleDateChange(firstTripDate)}
                        variant="secondary" size="sm" className={`text-xs ${date === firstTripDate ? chipActive : ''}`}
                      >
                        出发日 ({firstTripDate.slice(5)})
                      </Button>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label htmlFor={`${titleId}-date`} className="min-w-0 flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-field shadow-field text-xs text-[#363b45]">
                    <CalendarDays className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0" />
                    <Input
                      id={`${titleId}-date`} aria-label="支出日期"
                      type="date"
                      value={date}
                      onChange={(e) => handleDateChange(e.target.value)}
                      className="w-full min-w-0 text-xs font-medium"
                    />
                  </label>
                  <label htmlFor={`${titleId}-time`} className="min-w-0 flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-field shadow-field text-xs text-[#363b45]">
                    <Clock className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0" />
                    <Input
                      id={`${titleId}-time`} aria-label="支出时间"
                      type="time"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      className="w-full min-w-0 text-xs font-medium"
                    />
                  </label>
                </div>
              </div>

              {/* Optional Day & Place Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${titleId}-day`}
                    className="block text-[11px] font-semibold text-[#5f6672]"
                  >
                    归属行程天（选填）
                  </label>
                  <TripSelect aria-label="关联日期"
                    id={`${titleId}-day`}
                    value={dayId}
                    onValueChange={(nextValue) => handleDaySelect(nextValue)}
                    className="w-full min-w-0 px-2.5 text-xs font-medium"
                  >
                    <Option value="">不指定 / 行前准备</Option>
                    {days.map((d) => (
                      <Option key={d.id} value={d.id}>
                        Day {d.dayNumber}
                        {d.date ? ` (${d.date.slice(5)})` : ''}
                        {d.title ? ` · ${d.title.slice(0, 8)}` : ''}
                      </Option>
                    ))}
                  </TripSelect>
                </div>

                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${titleId}-place`}
                    className="text-[11px] font-semibold text-[#5f6672] inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3 text-[#9aa1ad]" />
                    关联地点（选填）
                  </label>
                  <TripSelect aria-label="关联地点"
                    id={`${titleId}-place`}
                    value={placeId}
                    onValueChange={(nextValue) => setPlaceId(nextValue)}
                    className="w-full min-w-0 px-2.5 text-xs font-medium"
                  >
                    <Option value="">不关联地点</Option>
                    {places.map((p) => (
                      <Option key={p.id} value={p.id}>
                        {p.name}
                      </Option>
                    ))}
                  </TripSelect>
                </div>
              </div>

              {/* Remark */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-note`}
                  className="text-xs font-semibold text-[#363b45] inline-flex items-center gap-1"
                >
                  <StickyNote className="w-3.5 h-3.5 text-[#9aa1ad]" />
                  备注说明（选填）
                </label>
                <Input
                  id={`${titleId}-note`}
                  type="text"
                  maxLength={120}
                  placeholder="如：西街姜母鸭、机场快线打车、伴手礼..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full px-3.5 text-xs"
                />
              </div>

              {/* Delete section (editing mode only, inline confirm without shifting buttons) */}
              {isEditing && expense && (
                <div className="pt-2 border-t border-slate-900/[0.06] flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-medium text-danger transition-opacity ${
                      confirmingDelete ? 'opacity-100' : 'opacity-0 select-none'
                    }`}
                    aria-hidden={!confirmingDelete}
                  >
                    确定删除这笔账单吗？
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {confirmingDelete ? (
                      <>
                        <Button variant="danger" size="sm"
                          type="button"
                          onPress={() => void commit(null)}
                          className="px-3 py-1.5 text-xs font-semibold min-w-0"
                        >
                          确认删除
                        </Button>
                        <Button variant="secondary" size="sm"
                          type="button"
                          onPress={() => setConfirmingDelete(false)}
                          className="text-xs"
                        >
                          取消
                        </Button>
                      </>
                    ) : (
                      <Button variant="danger-soft" size="sm"
                        type="button"
                        onPress={() => setConfirmingDelete(true)}
                        className="px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 min-w-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        删除此账单
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            {errorMsg && <p role="alert" className="px-5 py-2 text-xs text-danger font-medium">{errorMsg}</p>}
            <div className="px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-slate-900/[0.08] flex items-center gap-2.5 shrink-0">
              <Button variant="secondary" size="sm"
                type="button"
                isDisabled={saving}
                onPress={onClose}
                className="flex-1 text-xs"
              >
                取消
              </Button>
              <Button variant="primary" size="sm"
                type="submit"
                isDisabled={saving || reading || needsRate || Boolean(allocation.error)}
                className="flex-[1.6] text-xs"
              >
                {saving ? '保存中…' : isEditing ? '保存修改' : '记一笔'}
              </Button>
            </div>
          </form>
        </Surface>
      </div>
    </Modal>
  );
};
