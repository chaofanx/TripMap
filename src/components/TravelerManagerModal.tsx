import type React from 'react';
import { useEffect, useState } from 'react';
import { Check, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import { Glass } from '@/components/glass/glass';
import type { TripPlan, TripTraveler } from '@/types/trip';
import {
  createDefaultTravelers,
  pickTravelerColor,
  TRAVELER_PALETTE,
} from '@/utils/expenseSplit';

export interface TravelerManagerModalProps {
  isOpen: boolean;
  trip: TripPlan;
  currentUser?: { id: string; displayName: string } | null;
  onClose: () => void;
  onSave: (travelers: TripTraveler[], travelersCount: number) => void;
}

export const TravelerManagerModal: React.FC<TravelerManagerModalProps> = ({
  isOpen,
  trip,
  currentUser,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<TripTraveler[]>([]);
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newColor, setNewColor] = useState(TRAVELER_PALETTE[0]);
  const [colorPickerId, setColorPickerId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const initial = trip.travelers ? trip.travelers.map((t) => ({ ...t })) : [];
    setDraft(initial);
    setNewName('');
    setNewNote('');
    setNewColor(pickTravelerColor(initial.length));
    setColorPickerId(null);
    setErrorMsg('');
  }, [isOpen, trip.travelers]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const expenseCountByTraveler = new Map<string, number>();
  for (const exp of trip.expenses || []) {
    if (exp.paidBy) {
      expenseCountByTraveler.set(
        exp.paidBy,
        (expenseCountByTraveler.get(exp.paidBy) || 0) + 1
      );
    }
    for (const sp of exp.splits || []) {
      if (sp.travelerId && sp.travelerId !== exp.paidBy) {
        expenseCountByTraveler.set(
          sp.travelerId,
          (expenseCountByTraveler.get(sp.travelerId) || 0) + 1
        );
      }
    }
  }

  const handleAdd = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (draft.length >= 100) {
      setErrorMsg('最多支持添加 100 位同行人');
      return;
    }
    const next: TripTraveler = {
      id: `trv_${crypto.randomUUID()}`,
      name: trimmed.slice(0, 100),
      color: newColor,
      note: newNote.trim().slice(0, 200) || undefined,
    };
    const nextList = [...draft, next];
    setDraft(nextList);
    setNewName('');
    setNewNote('');
    setNewColor(pickTravelerColor(nextList.length));
    setErrorMsg('');
  };

  const handleAddCurrentUser = () => {
    if (!currentUser) return;
    if (draft.some((t) => t.userId === currentUser.id)) return;
    const nextList: TripTraveler[] = [
      ...draft,
      {
        id: `trv_${crypto.randomUUID()}`,
        name: currentUser.displayName.slice(0, 100),
        color: pickTravelerColor(draft.length),
        userId: currentUser.id,
      },
    ];
    setDraft(nextList);
    setNewColor(pickTravelerColor(nextList.length));
  };

  const handleQuickInit = () => {
    const initialized = createDefaultTravelers(trip.travelersCount, currentUser);
    setDraft(initialized);
    setNewColor(pickTravelerColor(initialized.length));
  };

  const handleUpdate = (id: string, patch: Partial<TripTraveler>) => {
    setDraft((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
    );
    if (errorMsg) setErrorMsg('');
  };

  const handleRemove = (id: string) => {
    setDraft((prev) => prev.filter((t) => t.id !== id));
    if (colorPickerId === id) setColorPickerId(null);
  };

  const handleCommit = () => {
    const cleaned: TripTraveler[] = [];
    for (const t of draft) {
      const name = t.name.trim();
      if (!name) {
        setErrorMsg('请为每位同行人填写昵称，或先移除空行');
        return;
      }
      cleaned.push({
        ...t,
        name: name.slice(0, 100),
        note: t.note?.trim().slice(0, 200) || undefined,
      });
    }
    onSave(
      cleaned,
      cleaned.length > 0 ? cleaned.length : Math.max(1, trip.travelersCount)
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[2100] flex items-center justify-center bg-slate-900/25 p-3 sm:p-4"
      onClick={onClose}
    >
      <Glass
        intensity="thick"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-3xl overflow-hidden flex flex-col max-h-[88dvh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-[#4A6FA5]/12 text-[#4A6FA5] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900 leading-tight">
                同行人管理
              </h2>
              <p className="text-[11px] text-slate-500">
                设置昵称、备注与色标，同步用于按人记账、智能分账和清单指派
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭同行人管理"
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {draft.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300/80 bg-white/40 p-6 text-center space-y-3">
              <p className="text-xs text-slate-600">
                当前行程尚未配置具名同行人（默认按 {trip.travelersCount} 人计算人均）。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleQuickInit}
                  className="px-3.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  一键初始化 {Math.min(20, Math.max(1, trip.travelersCount))} 位同行人
                </button>
                {currentUser && (
                  <button
                    type="button"
                    onClick={handleAddCurrentUser}
                    className="px-3 py-1.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    先添加我 ({currentUser.displayName})
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {draft.map((member) => {
                const linkedCount = expenseCountByTraveler.get(member.id) || 0;
                const pickingColor = colorPickerId === member.id;
                return (
                  <div
                    key={member.id}
                    className="rounded-2xl border border-white/75 bg-white/55 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setColorPickerId(pickingColor ? null : member.id)
                        }
                        title="点击更换头像色标"
                        className="w-8 h-8 rounded-full text-xs font-bold text-white shrink-0 flex items-center justify-center cursor-pointer ring-2 ring-white/80 shadow-xs hover:scale-105 transition"
                        style={{ backgroundColor: member.color }}
                      >
                        {Array.from(member.name.trim())[0] || '?'}
                      </button>

                      <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          maxLength={100}
                          value={member.name}
                          onChange={(e) =>
                            handleUpdate(member.id, { name: e.target.value })
                          }
                          placeholder="输入昵称（必填）"
                          aria-label="同行人昵称"
                          className="w-full px-3 py-1.5 rounded-xl tripmap-glass-input text-xs font-semibold text-slate-900 placeholder:text-slate-400"
                        />
                        <input
                          type="text"
                          maxLength={200}
                          value={member.note || ''}
                          onChange={(e) =>
                            handleUpdate(member.id, { note: e.target.value })
                          }
                          placeholder="备注（如：开车 / 管账 / 不吃辣）"
                          aria-label="同行人备注"
                          className="w-full px-3 py-1.5 rounded-xl tripmap-glass-input text-xs text-slate-700 placeholder:text-slate-400"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemove(member.id)}
                        title={
                          linkedCount > 0
                            ? `移除（已关联 ${linkedCount} 笔账单，历史账目会保留）`
                            : '移除该同行人'
                        }
                        aria-label={`移除${member.name || '同行人'}`}
                        className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {pickingColor && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 pl-10">
                        {TRAVELER_PALETTE.map((hex) => {
                          const active = member.color === hex;
                          return (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => {
                                handleUpdate(member.id, { color: hex });
                                setColorPickerId(null);
                              }}
                              aria-label={`选择色标 ${hex}`}
                              className={`w-6 h-6 rounded-full cursor-pointer flex items-center justify-center transition ${
                                active
                                  ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                                  : 'hover:scale-105'
                              }`}
                              style={{ backgroundColor: hex }}
                            >
                              {active && <Check className="w-3 h-3 text-white" />}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {linkedCount > 0 && (
                      <div className="pl-10 text-[10px] text-slate-400">
                        已参与 {linkedCount} 笔账单
                        {member.userId === currentUser?.id ? ' · 当前账号' : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Add New Traveler Form */}
          <form
            onSubmit={handleAdd}
            className="rounded-2xl border border-[#4A6FA5]/20 bg-[#4A6FA5]/[0.05] p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                添加新同行人
              </span>
              {currentUser && !draft.some((t) => t.userId === currentUser.id) && (
                <button
                  type="button"
                  onClick={handleAddCurrentUser}
                  className="text-[11px] font-semibold text-[#2E4D7B] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> 引入当前账号 ({currentUser.displayName})
                </button>
              )}
            </div>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <div className="flex items-center gap-1 shrink-0">
                {TRAVELER_PALETTE.slice(0, 5).map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setNewColor(hex)}
                    aria-label={`新成员色标 ${hex}`}
                    className={`w-5 h-5 rounded-full cursor-pointer transition ${
                      newColor === hex
                        ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <input
                type="text"
                maxLength={100}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="昵称（如：小明）"
                className="flex-1 min-w-[110px] px-3 py-1.5 rounded-xl tripmap-glass-input text-xs text-slate-900"
              />
              <input
                type="text"
                maxLength={200}
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="备注（选填）"
                className="flex-1 min-w-[110px] px-3 py-1.5 rounded-xl tripmap-glass-input text-xs text-slate-700"
              />
              <button
                type="submit"
                disabled={!newName.trim()}
                className="px-3.5 py-1.5 rounded-xl glass-btn-primary text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> 添加
              </button>
            </div>
          </form>

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-rose-600 px-1">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-white/35 border-t border-slate-900/[0.08] flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500">
            共 {draft.length} 位具名成员
            {draft.length === 0 ? `（保留默认 ${trip.travelersCount} 人）` : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-full glass-btn text-xs font-semibold cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleCommit}
              className="px-5 py-2 rounded-full glass-btn-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> 保存同行人
            </button>
          </div>
        </div>
      </Glass>
    </div>
  );
};

export default TravelerManagerModal;
