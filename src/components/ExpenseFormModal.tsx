'use client';

import { Button, Input, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { TripDateField, TripTimeField } from '@/components/ui/ScheduleFields';
import { ChoiceGroup, Segments } from '@/components/ui/ChoiceGroup';
import { CurrencySelect } from './CurrencySelect';
import { loadRates } from '@/services/expenseService';
import { unit, type Currency, type Exchange, type Rates } from '@/types/currency';
import { converted, exchangeRate } from '@/utils/ledger';
import { Modal } from './ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  ScanLine,
  MapPin,
  StickyNote,
  Trash2,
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
import { classifyDescriptionWithJev } from '../services/billClassification';
import {
  type ReceiptVerifyField,
  screenReceiptWithJev,
  verifyReceiptWithJev,
} from '../services/jevService';
import { parseExpenseReceipt } from '../services/llmService';
import { compressImageForLlm } from '../utils/imageCompress';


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
    <section className="space-y-2.5 rounded-xl bg-surface-secondary p-3 text-xs text-ink-secondary">
      <h2 className="font-semibold">付款人与分摊</h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted">付款人</span>
        <ChoiceGroup label="付款人" value={`:${paidBy}`} onChange={key => onChange({ payer: key.slice(1) })}
          className="tm-choices">
          {legacy && <ToggleButton id=":">不指定</ToggleButton>}
          {members.map(({ id, name, color, userId }) => (
            <ToggleButton key={id} id={`:${id}`}>
              <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              <span className="max-w-28 truncate">{name}</span>
              {currentUserId && userId === currentUserId && <span className="text-[10px] opacity-80">我</span>}
            </ToggleButton>
          ))}
        </ChoiceGroup>
      </div>
      {!paidBy ? (
        <p className="text-[11px] text-muted">未指定付款人的账单不计入智能分账。</p>
      ) : (
        <>
          <Segments label="分摊方式" value={mode} onChange={value => onChange({ mode: value })}
            className="grid w-full grid-cols-2 min-[420px]:grid-cols-4 gap-0.5">
            {(Object.keys(SPLIT_MODE_LABELS) as ExpenseSplitMode[]).map(value => (
              <ToggleButton key={value} id={value} className="w-full px-2 text-[11px]">
                {SPLIT_MODE_LABELS[value]}
              </ToggleButton>
            ))}
          </Segments>
          {mode === 'equal' || mode === 'personal' ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted">{mode === 'equal' ? '参与人' : '受益人'}</span>
              <ToggleButtonGroup isDetached className="tm-choices"
                aria-label={mode === 'equal' ? '参与人' : '受益人'}
                selectionMode={mode === 'equal' ? 'multiple' : 'single'}
                disallowEmptySelection={mode === 'personal'}
                selectedKeys={mode === 'equal' ? participants : [beneficiary]}
                onSelectionChange={keys => {
                  const ids = Array.from(keys, String);
                  onChange(mode === 'personal'
                    ? { beneficiary: ids[0] === paidBy ? undefined : ids[0] }
                    : { participants: ids });
                }}>
                {members.map(({ id, name }) => (
                  <ToggleButton key={id} id={id}>
                    <span className="max-w-28 truncate">{name}</span>
                    {(mode === 'equal' ? participants.includes(id) : beneficiary === id) && (
                      <span className="tabular-nums">{prefix}{preview.get(id)?.toFixed(2)}</span>
                    )}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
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
          <p aria-live="polite" className={error ? 'text-danger' : 'text-success-soft-foreground'}>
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
  jevConfigured?: boolean;
  jevImagesEnabled?: boolean;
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
  jevConfigured = false,
  jevImagesEnabled = false,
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
  const [receiptPreview, setReceiptPreview] = useState('');
  const [receiptVerify, setReceiptVerify] = useState<ReceiptVerifyField[]>([]);
  const [receiptNotice, setReceiptNotice] = useState('');
  useEffect(() => {
    if (isOpen) return;
    setReceiptPreview('');
    setReceiptVerify([]);
    setReceiptNotice('');
  }, [isOpen]);
  const readReceipt = async (file: File) => {
    if (reading || saving) return;
    setReading(true);
    setErrorMsg('');
    setReceiptPreview('');
    setReceiptVerify([]);
    setReceiptNotice('');
    try {
      const imageDataUrl = await compressImageForLlm(file, 1568);
      if (jevImagesEnabled) {
        const screened = await screenReceiptWithJev(imageDataUrl);
        if (screened?.ok && !screened.isReceipt && screened.score < 0.25) {
          setErrorMsg('该图片看起来不是小票或支付截图，已跳过 AI 识别。请更换票据截图后重试。');
          return;
        }
      }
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

      const tasks: Promise<void>[] = [];
      if (jevConfigured && fields.note) {
        tasks.push(
          classifyDescriptionWithJev(fields.note).then((refined) => {
            if (!refined) return;
            const currentMissingOrOther = !fields.category || fields.category === 'other';
            const highConfNonOther = refined.category !== 'other' && (refined.confidence ?? 0) >= 0.75;
            if (currentMissingOrOther || highConfNonOther) {
              setCategory(refined.category);
              if (fields.category && fields.category !== refined.category) {
                setReceiptNotice(`Jev 已将分类校准为「${EXPENSE_CATEGORY_META[refined.category].label}」`);
              }
            }
          })
        );
      }
      if (jevImagesEnabled && (fields.amount || fields.date)) {
        setReceiptPreview(imageDataUrl);
        tasks.push(
          verifyReceiptWithJev({
            imageDataUrl,
            ...(fields.amount ? { amount: `${fields.currency ?? currency} ${fields.amount}`.trim() } : {}),
            ...(fields.date ? { date: fields.date } : {}),
            ...(fields.note ? { note: fields.note } : {}),
          }).then((verified) => {
            if (verified?.ok && verified.fields.length) {
              setReceiptVerify(verified.fields);
            }
          })
        );
      }
      await Promise.allSettled(tasks);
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
    }} title={expense ? "编辑支出" : "新增支出"} onDismiss={onClose} locked={saving} closeOnBackdrop className="w-full max-w-md">
      <Modal.Header
        icon={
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
        }
        title={<span id={titleId}>{isEditing ? '编辑账单' : '记一笔'}</span>}
        subtitle={`按 ${settlement} 结算 · 分摊金额按支出币种填写`}
        onClose={onClose}
        closeLabel="关闭记账窗口"
        closeDisabled={saving}
      />

      <form
        onSubmit={handleSubmit}
        className="flex flex-col flex-1 min-h-0"
      >
        <div inert={saving || reading} className="p-5 space-y-4 overflow-y-auto overscroll-contain flex-1">
              {llmConfigured && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 rounded-xl bg-surface-secondary p-2">
                    <input hidden type="file" ref={receiptInput} accept="image/*" onChange={event => {
                      const file = event.target.files?.[0];
                      if (file) void readReceipt(file);
                      event.target.value = '';
                    }} />
                    <Button type="button" size="sm" variant="secondary" className="text-accent-soft-foreground"
                      onPress={() => receiptInput.current?.click()}>
                      <ScanLine className="size-4 shrink-0" />{reading ? '识别中…' : '识图填单'}
                    </Button>
                    <span className="text-xs text-muted">选图或粘贴小票交给 AI 识别，核对后保存</span>
                  </div>
                  {receiptNotice && (
                    <p className="text-[11px] text-accent px-1">{receiptNotice}</p>
                  )}
                  {receiptPreview && receiptVerify.length > 0 && (
                    <div className="rounded-xl border border-separator bg-surface-secondary/50 p-2 flex items-start gap-3">
                      <div className="relative w-20 shrink-0 overflow-hidden rounded-lg border border-hairline bg-surface">
                        {/* biome-ignore lint/performance/noImgElement: local compressed DataURL thumbnail with overlay boxes */}
                        <img src={receiptPreview} alt="票据核对缩略图" className="block w-full h-auto" />
                        {receiptVerify.map((field) =>
                          field.box ? (
                            <span
                              key={field.field}
                              title={`${field.label}${field.verified ? '已核对' : '请复核'}`}
                              className={`pointer-events-none absolute border-2 rounded-sm ${
                                field.verified ? 'border-emerald-500 bg-emerald-500/15' : 'border-amber-500 bg-amber-500/15'
                              }`}
                              style={{
                                top: `${field.box.top * 100}%`,
                                left: `${field.box.left * 100}%`,
                                width: `${(field.box.right - field.box.left) * 100}%`,
                                height: `${(field.box.bottom - field.box.top) * 100}%`,
                              }}
                            />
                          ) : null
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1 text-[11px]">
                        <p className="font-semibold text-foreground">Jev 票据核对</p>
                        <div className="flex flex-wrap gap-1.5">
                          {receiptVerify.map((field) => (
                            <span
                              key={field.field}
                              className={`rounded-full px-2 py-0.5 font-medium ${
                                field.verified
                                  ? 'bg-emerald-500/15 text-success-soft-foreground'
                                  : 'bg-warning-soft text-warning-soft-foreground'
                              }`}
                            >
                              {field.label}：{field.verified ? '已核对' : '请人工复核'}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-amount`}
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  支出金额
                </label>
                <div className="flex items-center gap-2 px-3 py-2.5 sm:px-3.5 sm:py-2.5 rounded-xl bg-field border border-[var(--field-border)] shadow-field focus-within:bg-field-focus focus-within:border-accent/50 focus-within:ring-3 focus-within:ring-accent/15 transition">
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
                  <div className="space-y-2 rounded-xl bg-surface-secondary p-3 text-xs text-muted">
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
                        <label htmlFor={`${titleId}-settled`} className="font-semibold text-ink-secondary">
                          实际结算金额（{settlement}，选填）
                        </label>
                        {hasSettledInput && (
                          <Button variant="ghost" size="sm" type="button"
                            className="h-auto px-1.5 py-0.5 text-[11px] text-muted hover:text-foreground"
                            onPress={() => setSettledText('')}>
                            清除
                          </Button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 rounded-xl bg-surface px-3 py-1.5 border border-transparent focus-within:border-accent/50 focus-within:ring-3 focus-within:ring-accent/15 transition">
                        <span className="text-xs font-semibold text-muted select-none shrink-0">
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

              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-ink-secondary">
                  消费分类
                </span>
                <ChoiceGroup label="消费分类" value={category} className="grid w-full grid-cols-4 gap-2"
                  onChange={next => {
                    setCategory(next);
                    if (next !== 'other') setCustomIcon('');
                  }}>
                  {EXPENSE_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    return (
                      <ToggleButton key={cat.id} id={cat.id} variant="ghost"
                        className={`w-full h-auto min-w-0 flex flex-col items-center justify-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                          selected
                            ? ''
                            : 'bg-surface-secondary border-transparent text-muted hover:bg-surface-tertiary'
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
                      </ToggleButton>
                    );
                  })}
                </ChoiceGroup>
              </div>

              {category === 'other' && (
                <div className="space-y-1.5 bg-surface-secondary rounded-xl p-3">
                  <div className="flex items-center justify-between text-[11px] text-muted font-medium">
                    <span>可选自定义图标（仅「其他」分类）</span>
                    {customIcon && (
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => setCustomIcon('')}
                        className="text-subtle hover:text-ink-secondary"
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
                              ? 'bg-surface shadow-xs ring-1 ring-accent/40'
                              : 'hover:bg-surface-hover'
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

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-ink-secondary">
                  日期与时间
                </span>
                <ChoiceGroup label="快捷日期" value={date} onChange={handleDateChange} className="tm-choices">
                  <ToggleButton id={todayStr}>今天</ToggleButton>
                  <ToggleButton id={yesterdayStr}>昨天</ToggleButton>
                  {firstTripDate && firstTripDate !== todayStr && firstTripDate !== yesterdayStr && (
                    <ToggleButton id={firstTripDate}>出发日 ({firstTripDate.slice(5)})</ToggleButton>
                  )}
                </ChoiceGroup>

                <div className="grid grid-cols-2 gap-2">
                  <TripDateField label="支出日期" value={date} onChange={handleDateChange} className="w-full" />
                  <TripTimeField label="支出时间" value={time} onChange={setTime} className="w-full text-xs font-medium" />
                </div>
              </div>

              {/* Optional Day & Place Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${titleId}-day`}
                    className="block text-[11px] font-semibold text-muted"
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
                    className="text-[11px] font-semibold text-muted inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3 text-subtle" />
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

              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-note`}
                  className="text-xs font-semibold text-ink-secondary inline-flex items-center gap-1"
                >
                  <StickyNote className="w-3.5 h-3.5 text-subtle" />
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
                <div className="pt-2 border-t border-separator flex items-center justify-between gap-2">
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

            {errorMsg && <p role="alert" className="px-5 py-2 text-xs text-danger font-medium">{errorMsg}</p>}
            <Modal.Footer className="flex items-center gap-2.5">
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
            </Modal.Footer>
          </form>
    </Modal>
  );
};
