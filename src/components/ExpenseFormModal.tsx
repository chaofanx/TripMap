import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  CalendarDays,
  Clock,
  MapPin,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { Glass } from '@/components/glass/glass';
import { ExpenseCategoryIcon } from '@/components/icons/TripIcons';
import type {
  ExpenseCategory,
  PlaceItem,
  TripDay,
  TripExpense,
} from '@/types/trip';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_META,
  getNowTimeStr,
  getTodayDateStr,
  getYesterdayDateStr,
  OTHER_EXPENSE_EMOJIS,
  roundMoney,
  type ExpensePrefill,
} from '@/utils/expense';

export interface ExpenseFormModalProps {
  isOpen: boolean;
  expense: TripExpense | null;
  prefill?: ExpensePrefill | null;
  days: TripDay[];
  places: PlaceItem[];
  onClose: () => void;
  onCommit: (expense: TripExpense | null) => Promise<void>;
}

export const ExpenseFormModal: React.FC<ExpenseFormModalProps> = ({
  isOpen,
  expense,
  prefill,
  days,
  places,
  onClose,
  onCommit,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  const [amountText, setAmountText] = useState('');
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
  }, [isOpen, expense, prefill, days]);

  // Sync native <dialog> top-layer modal open/close state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
      // Ensure amount input gets focus cleanly on open
      requestAnimationFrame(() => {
        if (!expense) {
          amountInputRef.current?.focus();
        }
      });
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, expense]);

  // Native close event & fallback light-dismiss for browsers without `closedby="any"` (e.g. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const targetEl = cardRef.current || dialog;
      const rect = targetEl.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    const needsFallback =
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype);

    const handlePointerDown = (e: PointerEvent) => {
      if (!needsFallback) return;
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (!needsFallback) return;
      if (!saving && pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    if (needsFallback) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (needsFallback) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
    };
  }, [onClose, saving]);

  const handleAmountChange = (raw: string) => {
    // Allow digits and a single decimal point with up to 2 fractional digits
    const cleaned = raw.replace(/[^\d.]/g, '');
    const parts = cleaned.split('.');
    if (parts.length > 2) return;
    if (parts[1] && parts[1].length > 2) return;
    setAmountText(cleaned);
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

  const commit = async (next: TripExpense | null) => {
    if (saving) return;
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
      setErrorMsg('单笔金额不能超过 9,999,999 元');
      amountInputRef.current?.focus();
      return;
    }

    const saved: TripExpense = {
      id: expense?.id || draft.id,
      category,
      customIcon: category === 'other' && customIcon ? customIcon : undefined,
      amount: roundMoney(numeric),
      date: date || getTodayDateStr(),
      time: time || getNowTimeStr(),
      dayId: dayId || undefined,
      placeId: placeId || undefined,
      note: note.trim() || undefined,
      createdAt: expense?.createdAt || draft.createdAt,
    };

    void commit(saved);
  };

  const activeCatMeta = EXPENSE_CATEGORY_META[category];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={e => { if (saving) e.preventDefault(); }}
      {...({ closedby: saving ? 'none' : 'any' } as Record<string, string>)}
      className="tripmap-dialog"
    >
      <div ref={cardRef} className="w-full">
        <Glass
          intensity="thick"
          className="rounded-3xl max-sm:rounded-b-none w-full overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)] max-sm:max-h-[92dvh]"
        >
          {/* Mobile sheet handle */}
          <div className="sm:hidden pt-2.5 flex justify-center shrink-0">
            <div className="w-10 h-1 rounded-full bg-slate-400/50" />
          </div>

          {/* Header */}
          <div className="flex items-center justify-between px-5 py-3.5 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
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
                  className="text-base font-bold text-slate-900 leading-tight"
                >
                  {isEditing ? '编辑账单' : '记一笔'}
                </h1>
                <p className="text-[11px] text-slate-500">
                  人民币 (CNY) · 实时同步行程账本
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="关闭记账窗口"
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Form Body */}
          <form
            onSubmit={handleSubmit}
            className="flex flex-col flex-1 min-h-0"
          >
            <div inert={saving} className="p-5 space-y-4 overflow-y-auto flex-1">
              {/* Amount Input */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-amount`}
                  className="block text-xs font-semibold text-slate-700"
                >
                  支出金额
                </label>
                <div className="flex items-center gap-2 px-4 py-3 rounded-2xl tripmap-glass-input focus-within:bg-white/80 focus-within:border-[#4A6FA5]/50 focus-within:shadow-[0_0_0_3px_rgba(74,111,165,0.12)]">
                  <span className="text-2xl font-bold text-slate-400 select-none">
                    ¥
                  </span>
                  <input
                    id={`${titleId}-amount`}
                    ref={amountInputRef}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={amountText}
                    onChange={(e) => handleAmountChange(e.target.value)}
                    className="w-full text-3xl font-bold tracking-tight text-slate-900 bg-transparent placeholder:text-slate-300 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* Category Grid */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-700">
                  消费分类
                </span>
                <div className="grid grid-cols-4 gap-2">
                  {EXPENSE_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => {
                          setCategory(cat.id);
                          if (cat.id !== 'other') {
                            setCustomIcon('');
                          }
                        }}
                        className={`flex flex-col items-center justify-center gap-1 py-2.5 px-1 rounded-2xl border text-xs font-semibold transition cursor-pointer ${
                          selected
                            ? 'shadow-sm'
                            : 'bg-white/45 border-white/70 text-slate-600 hover:bg-white/70'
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
                          className="w-7 h-7 rounded-xl flex items-center justify-center"
                          style={{
                            backgroundColor: selected
                              ? cat.color
                              : 'rgba(255,255,255,0.75)',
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
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom Emoji Picker for 'other' category */}
              {category === 'other' && (
                <div className="space-y-1.5 bg-white/35 border border-white/65 rounded-2xl p-3">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 font-medium">
                    <span>可选自定义图标（仅「其他」分类）</span>
                    {customIcon && (
                      <button
                        type="button"
                        onClick={() => setCustomIcon('')}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        恢复默认
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {OTHER_EXPENSE_EMOJIS.map((emoji) => {
                      const active = customIcon === emoji;
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setCustomIcon(active ? '' : emoji)}
                          className={`h-8 rounded-xl text-base flex items-center justify-center transition cursor-pointer ${
                            active
                              ? 'glass-btn-active scale-105'
                              : 'bg-white/55 hover:bg-white/85 border border-white/70'
                          }`}
                        >
                          {emoji}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Date & Time */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-700">
                  日期与时间
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleDateChange(todayStr)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                      date === todayStr ? 'glass-btn-active' : 'glass-btn'
                    }`}
                  >
                    今天
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDateChange(yesterdayStr)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                      date === yesterdayStr ? 'glass-btn-active' : 'glass-btn'
                    }`}
                  >
                    昨天
                  </button>
                  {firstTripDate &&
                    firstTripDate !== todayStr &&
                    firstTripDate !== yesterdayStr && (
                      <button
                        type="button"
                        onClick={() => handleDateChange(firstTripDate)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                          date === firstTripDate
                            ? 'glass-btn-active'
                            : 'glass-btn'
                        }`}
                      >
                        出发日 ({firstTripDate.slice(5)})
                      </button>
                    )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="min-w-0 flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl tripmap-glass-input text-xs text-slate-700">
                    <CalendarDays className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="date"
                      value={date}
                      onChange={(e) => handleDateChange(e.target.value)}
                      className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 focus:outline-none"
                    />
                  </label>
                  <label className="min-w-0 flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl tripmap-glass-input text-xs text-slate-700">
                    <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="time"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-800 focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {/* Optional Day & Place Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${titleId}-day`}
                    className="block text-[11px] font-semibold text-slate-600"
                  >
                    归属行程天（选填）
                  </label>
                  <select
                    id={`${titleId}-day`}
                    value={dayId}
                    onChange={(e) => handleDaySelect(e.target.value)}
                    className="w-full min-w-0 px-2.5 py-2 rounded-xl tripmap-glass-input text-xs font-medium text-slate-800"
                  >
                    <option value="">不指定 / 行前准备</option>
                    {days.map((d) => (
                      <option key={d.id} value={d.id}>
                        Day {d.dayNumber}
                        {d.date ? ` (${d.date.slice(5)})` : ''}
                        {d.title ? ` · ${d.title.slice(0, 8)}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0 space-y-1">
                  <label
                    htmlFor={`${titleId}-place`}
                    className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1"
                  >
                    <MapPin className="w-3 h-3 text-slate-400" />
                    关联地点（选填）
                  </label>
                  <select
                    id={`${titleId}-place`}
                    value={placeId}
                    onChange={(e) => setPlaceId(e.target.value)}
                    className="w-full min-w-0 px-2.5 py-2 rounded-xl tripmap-glass-input text-xs font-medium text-slate-800"
                  >
                    <option value="">不关联地点</option>
                    {places.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Remark */}
              <div className="space-y-1.5">
                <label
                  htmlFor={`${titleId}-note`}
                  className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                >
                  <StickyNote className="w-3.5 h-3.5 text-slate-400" />
                  备注说明（选填）
                </label>
                <input
                  id={`${titleId}-note`}
                  type="text"
                  maxLength={120}
                  placeholder="如：西街姜母鸭、机场快线打车、伴手礼..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl tripmap-glass-input text-xs text-slate-800 placeholder:text-slate-400"
                />
              </div>

              {/* Delete section (editing mode only, inline confirm without shifting buttons) */}
              {isEditing && expense && (
                <div className="pt-2 border-t border-slate-900/[0.06] flex items-center justify-between gap-2">
                  <span
                    className={`text-xs font-medium text-rose-600 transition-opacity ${
                      confirmingDelete ? 'opacity-100' : 'opacity-0 select-none'
                    }`}
                    aria-hidden={!confirmingDelete}
                  >
                    确定删除这笔账单吗？
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {confirmingDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void commit(null)}
                          className="px-3 py-1.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer transition"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingDelete(false)}
                          className="px-3 py-1.5 rounded-full glass-btn text-xs font-semibold cursor-pointer"
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingDelete(true)}
                        className="px-3 py-1.5 rounded-full text-xs font-semibold text-rose-600 hover:bg-rose-500/10 inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        删除此账单
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Actions */}
            {errorMsg && <p role="alert" className="px-5 py-2 text-xs text-rose-600 font-medium">{errorMsg}</p>}
            <div className="px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] bg-white/35 border-t border-slate-900/[0.08] flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={onClose}
                className="flex-1 py-2.5 rounded-full glass-btn text-xs font-semibold cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-[1.6] py-2.5 rounded-full glass-btn-primary text-xs font-semibold cursor-pointer"
              >
                {saving ? '保存中…' : isEditing ? '保存修改' : '记一笔'}
              </button>
            </div>
          </form>
        </Glass>
      </div>
    </dialog>
  );
};
