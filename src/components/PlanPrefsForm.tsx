import { Select } from 'radix-ui';
import { Check, ChevronDown } from 'lucide-react';
import type React from 'react';
import type { PlanPrefs } from '../types/trip';

interface PlanPrefsFormProps {
  value: PlanPrefs;
  onChange: (next: PlanPrefs) => void;
  compact?: boolean;
}

const inputCls =
  'px-2 py-1 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-violet-500';

function PreferenceSelect<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
      <span className="w-14 shrink-0">{label}</span>
      <Select.Root value={value} onValueChange={(next) => onChange(next as T)}>
        <Select.Trigger aria-label={label} className={`${inputCls} flex flex-1 items-center justify-between gap-1`}>
          <Select.Value />
          <Select.Icon><ChevronDown size={14} /></Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content position="popper" sideOffset={4} className="glass-thick z-[2250] min-w-(--radix-select-trigger-width) rounded-xl p-1 shadow-lg">
            <Select.Viewport>
              {(Object.keys(options) as T[]).map((key) => (
                <Select.Item key={key} value={key} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 text-xs outline-none data-highlighted:bg-sky-100">
                  <Select.ItemText>{options[key]}</Select.ItemText>
                  <Select.ItemIndicator><Check size={14} /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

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
        <PreferenceSelect
          label="游玩节奏"
          value={value.pace}
          options={{ relaxed: '轻松（少而精）', normal: '适中', packed: '紧凑（尽量多逛）' }}
          onChange={(pace) => set('pace', pace)}
        />
        <PreferenceSelect
          label="交通偏好"
          value={value.transportPref}
          options={{ prefer_walk: '近距离尽量步行', balanced: '综合选择', prefer_taxi: '尽量打车' }}
          onChange={(pref) => set('transportPref', pref)}
        />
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
