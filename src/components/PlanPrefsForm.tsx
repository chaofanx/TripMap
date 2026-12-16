import type React from 'react';
import type { PlanPrefs } from '../types/trip';

interface PlanPrefsFormProps {
  value: PlanPrefs;
  onChange: (next: PlanPrefs) => void;
  compact?: boolean;
}

const inputCls =
  'px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-violet-500';

const TimeRange: React.FC<{
  label: string;
  a: 'dayStart' | 'lunchStart' | 'dinnerStart';
  b: 'dayEnd' | 'lunchEnd' | 'dinnerEnd';
  value: PlanPrefs;
  onChange: (next: PlanPrefs) => void;
}> = ({ label, a, b, value, onChange }) => (
  <div className="flex items-center gap-1.5">
    <span className="w-14 shrink-0 text-[11px] font-semibold text-slate-600">
      {label}
    </span>
    <input
      type="time"
      value={value[a]}
      onChange={(e) => onChange({ ...value, [a]: e.target.value })}
      className={inputCls}
    />
    <span className="text-slate-400 text-xs">至</span>
    <input
      type="time"
      value={value[b]}
      onChange={(e) => onChange({ ...value, [b]: e.target.value })}
      className={inputCls}
    />
  </div>
);

export const PlanPrefsForm: React.FC<PlanPrefsFormProps> = ({
  value,
  onChange,
  compact,
}) => {
  const set = <K extends keyof PlanPrefs>(k: K, v: PlanPrefs[K]) =>
    onChange({ ...value, [k]: v });

  return (
    <div className="space-y-2.5">
      <div
        className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}
      >
        <TimeRange label="每天活动" a="dayStart" b="dayEnd" value={value} onChange={onChange} />
        <TimeRange label="午餐时段" a="lunchStart" b="lunchEnd" value={value} onChange={onChange} />
        <TimeRange label="晚餐时段" a="dinnerStart" b="dinnerEnd" value={value} onChange={onChange} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
          <span className="w-14 shrink-0">游玩节奏</span>
          <select
            value={value.pace}
            onChange={(e) => set('pace', e.target.value as PlanPrefs['pace'])}
            className={`${inputCls} flex-1`}
          >
            <option value="relaxed">轻松（少而精）</option>
            <option value="normal">适中</option>
            <option value="packed">紧凑（尽量多逛）</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
          <span className="w-14 shrink-0">交通偏好</span>
          <select
            value={value.transportPref}
            onChange={(e) =>
              set('transportPref', e.target.value as PlanPrefs['transportPref'])
            }
            className={`${inputCls} flex-1`}
          >
            <option value="prefer_walk">近距离尽量步行</option>
            <option value="balanced">综合选择</option>
            <option value="prefer_taxi">尽量打车</option>
          </select>
        </label>
      </div>

      <label className="flex items-start gap-1.5 text-[11px] font-semibold text-slate-600">
        <span className="w-14 shrink-0 pt-1">其他说明</span>
        <textarea
          rows={2}
          value={value.extraNotes}
          onChange={(e) => set('extraNotes', e.target.value)}
          placeholder="如：带老人和小孩、不吃辣、不想早起…"
          className={`${inputCls} flex-1 resize-none`}
        />
      </label>
    </div>
  );
};
