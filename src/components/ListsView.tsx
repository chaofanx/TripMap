import { GlassOption, GlassSelect } from '@/components/glass/select';
import { Button } from '@/components/glass/button';
import { Check, ListChecks, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Glass } from '@/components/glass/glass';
import type {
  TripChecklistGroup,
  TripChecklistItem,
  TripPlan,
  TripTraveler,
} from '@/types/trip';

export interface ListsViewProps {
  trip: TripPlan;
  onSaveChecklists: (groups: TripChecklistGroup[]) => void;
}

const recommendations = [
  { title: '行前待办', icon: '🗓️', items: ['证件', '车票', '预订确认', '离线地图', '充电宝'] },
  {
    title: '行李打包',
    icon: '🧳',
    items: ['换洗衣物', '洗漱用品', '常备药品', '防晒雨具', '相机充电器'],
  },
  { title: '购物伴手礼', icon: '🛍️', items: ['当地特产', '伴手礼清单'] },
];

const input = 'tripmap-glass-input min-w-0 rounded-xl px-3 py-2 text-sm';
const remove =
  'shrink-0 rounded-full p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-700';

function newItem(text: string, quantity?: string): TripChecklistItem {
  return { id: crypto.randomUUID(), text, done: false, quantity };
}

function EditableText({
  value,
  label,
  done,
  save,
}: {
  value: string;
  label: string;
  done?: boolean;
  save: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button
        type="button"
        aria-label={`${label} ${value}`}
        title="点击编辑"
        className={
          'min-w-0 flex-1 rounded-lg px-1 py-1.5 text-left wrap-anywhere hover:bg-white/50 ' +
          (done ? 'text-slate-500 line-through' : '')
        }
        onClick={() => setEditing(true)}
      >
        {value}
      </button>
    );
  return (
    <input
      aria-label={label}
      ref={(node) => node?.select()}
      defaultValue={value}
      maxLength={done === undefined ? 200 : 500}
      className={`${input} flex-1`}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.currentTarget.value = value;
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const text = event.target.value.trim();
        if (text && text !== value) save(text);
        setEditing(false);
      }}
    />
  );
}

function GroupCard({
  group,
  travelers,
  hideDone,
  update,
  onDelete,
}: {
  group: TripChecklistGroup;
  travelers: TripTraveler[];
  hideDone: boolean;
  update: (group: TripChecklistGroup) => void;
  onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const textInput = useRef<HTMLInputElement>(null);
  const done = group.items.filter((item) => item.done).length;
  const visible = group.items.filter((item) => !hideDone || !item.done);
  const full = group.items.length >= 500;
  function patch(id: string, change: Partial<TripChecklistItem>) {
    update({
      ...group,
      items: group.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
    });
  }

  return (
    <Glass className="min-w-0 space-y-3 rounded-3xl p-4">
      <div className="flex items-center gap-2 font-bold">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/60 text-lg">
          {group.icon || '📋'}
        </span>
        <EditableText
          value={group.title}
          label="编辑分组名称"
          save={(title) => update({ ...group, title })}
        />
        <span
          className={
            'rounded-full px-2 py-1 text-xs tabular-nums ' +
            (done && done === group.items.length
              ? 'bg-emerald-100 text-emerald-800'
              : 'bg-[#4A6FA5]/10 text-[#2C4A76]')
          }
        >
          {done}/{group.items.length}
        </span>
        <button
          type="button"
          className={remove}
          aria-label={`删除分组 ${group.title}`}
          onClick={() => setConfirm(true)}
        >
          <Trash2 size={16} />
        </button>
      </div>
      {confirm && (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl bg-rose-50/80 p-2 text-xs text-rose-800">
          <span className="mr-auto">删除分组及全部条目？</span>
          <button
            type="button"
            className="p-1 text-slate-600"
            onClick={() => setConfirm(false)}
          >
            取消
          </button>
          <button
            type="button"
            className="rounded-lg bg-rose-700 px-2 py-1 text-white"
            onClick={onDelete}
          >
            确认删除
          </button>
        </div>
      )}
      <ul className="divide-y divide-slate-900/5">
        {visible.map((item) => {
          const assignee = travelers.find((t) => t.id === item.assigneeId);
          return (
            <li key={item.id} className="flex items-center gap-1.5 py-1.5">
              <label className="relative grid size-7 shrink-0 cursor-pointer place-items-center">
                <input
                  type="checkbox"
                  checked={item.done}
                  aria-label={item.text}
                  onChange={(e) => patch(item.id, { done: e.target.checked })}
                  className="peer size-5 cursor-pointer appearance-none rounded-md border border-slate-400/60 bg-white/50 checked:border-[#4A6FA5] checked:bg-[#4A6FA5] focus-visible:ring-2"
                />
                <Check
                  className="pointer-events-none absolute hidden text-white peer-checked:block"
                  size={15}
                  strokeWidth={3}
                />
              </label>
              <EditableText
                value={item.text}
                label="编辑条目"
                done={item.done}
                save={(text) => patch(item.id, { text })}
              />
              {item.quantity && (
                <span
                  title={item.quantity}
                  className="max-w-14 truncate rounded-md bg-white/60 px-1 text-xs text-slate-600"
                >
                  ×{item.quantity}
                </span>
              )}
              {travelers.length > 0 && (
                <GlassSelect
                  className="max-w-20 cursor-pointer truncate rounded-full border border-white/60 bg-white/50 px-1 py-1 text-xs text-slate-700"
                  aria-label={`${item.text}的负责人`}
                  value={assignee?.id ?? ''}
                  style={{ borderColor: assignee?.color }}
                  onValueChange={(nextValue) => patch(item.id, { assigneeId: nextValue || undefined })}
                >
                  <GlassOption value="">未分配</GlassOption>
                  {travelers.map((t) => (
                    <GlassOption key={t.id} value={t.id}>
                      {t.name}
                    </GlassOption>
                  ))}
                </GlassSelect>
              )}
              <button
                type="button"
                className={remove}
                aria-label={`删除条目 ${item.text}`}
                onClick={() =>
                  update({ ...group, items: group.items.filter((i) => i.id !== item.id) })
                }
              >
                <X size={15} />
              </button>
            </li>
          );
        })}
      </ul>
      {!visible.length && (
        <p className="py-2 text-center text-xs text-slate-500">
          {done ? '本组已全部完成' : '还没有条目'}
        </p>
      )}
      {full ? (
        <p className="text-xs text-slate-500">本组已达 500 项上限</p>
      ) : (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            const text = String(data.get('text') || '').trim();
            const quantity = String(data.get('quantity') || '').trim();
            if (!text) return;
            update({ ...group, items: [...group.items, newItem(text, quantity || undefined)] });
            form.reset();
            textInput.current?.focus();
          }}
        >
          <input
            ref={textInput}
            name="text"
            required
            maxLength={500}
            aria-label={`${group.title}添加条目`}
            className={`${input} flex-1`}
            placeholder="添加条目..."
          />
          <input
            name="quantity"
            maxLength={100}
            aria-label="数量"
            className={`${input} w-16`}
            placeholder="数量"
          />
          <Button variant="tinted" size="custom"
            type="submit"
            className="p-2"
            aria-label="添加条目"
          >
            <Plus size={16} />
          </Button>
        </form>
      )}
    </Glass>
  );
}

export const ListsView = ({ trip, onSaveChecklists }: ListsViewProps) => {
  const [hideDone, setHideDone] = useState(false);
  const [creating, setCreating] = useState(false);
  const groups = trip.checklists ?? [];
  const items = groups.flatMap((group) => group.items);
  const done = items.filter((item) => item.done).length;
  const percent = items.length ? Math.round((done / items.length) * 100) : 0;
  const missing = recommendations.filter(
    (template) => !groups.some((g) => g.title.trim() === template.title)
  );
  const full = groups.length >= 100;
  function generate() {
    const additions = missing.slice(0, 100 - groups.length).map((template) => ({
      id: crypto.randomUUID(),
      title: template.title,
      icon: template.icon,
      items: template.items.map((text) => newItem(text)),
    }));
    onSaveChecklists([...groups, ...additions]);
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto text-sm text-slate-800">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto flex items-center gap-2 text-xl font-bold">
            <ListChecks className="text-[#4A6FA5]" />
            旅行清单
          </h1>
          <Button variant="secondary" size="custom"
            type="button"
            className="gap-1 px-3 py-2 text-xs font-semibold disabled:opacity-50"
            disabled={full || !missing.length}
            onClick={generate}
          >
            <Sparkles size={14} />
            一键生成推荐清单
          </Button>
          <Button
            type="button"
            variant="default" size="sm"
            disabled={full}
            onClick={() => setCreating(true)}
          >
            + 新建分组
          </Button>
        </div>
        <Glass className="space-y-3 rounded-3xl p-5">
          <div className="flex flex-wrap items-center gap-3">
            <strong className="text-xl text-[#2C4A76] tabular-nums">{percent}%</strong>
            <span className="text-xs text-slate-600">
              已完成 {done} / {items.length} 项
            </span>
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="size-4 accent-[#4A6FA5]"
                checked={hideDone}
                onChange={(e) => setHideDone(e.target.checked)}
              />
              隐藏已完成
            </label>
          </div>
          <progress
            aria-label="清单完成进度"
            value={done}
            max={items.length || 1}
            className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-[#4A6FA5] accent-[#4A6FA5]"
          />
        </Glass>
        {creating && !full && (
          <Glass className="rounded-2xl p-4">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const title = String(data.get('title') || '').trim();
                if (!title) return;
                onSaveChecklists([
                  ...groups,
                  {
                    id: crypto.randomUUID(),
                    title,
                    icon: String(data.get('icon') || '📋'),
                    items: [],
                  },
                ]);
                setCreating(false);
              }}
            >
              <GlassSelect name="icon" defaultValue="📋" aria-label="分组图标" className={input}>
                {['📋', '🗓️', '🧳', '🛍️', '📷', '🎒', '💊', '🍜'].map((icon) => (
                  <GlassOption key={icon} value={icon}>{icon}</GlassOption>
                ))}
              </GlassSelect>
              <input
                className={`${input} flex-1`}
                name="title"
                aria-label="分组名称"
                placeholder="分组名称"
                maxLength={200}
                required
                pattern=".*\S.*"
              />
              <button
                type="button"
                className="px-2 py-1 text-xs"
                onClick={() => setCreating(false)}
              >
                取消
              </button>
              <Button variant="default" size="sm" type="submit">
                创建分组
              </Button>
            </form>
          </Glass>
        )}
        {full && <p className="text-xs text-slate-500">已达 100 个分组上限</p>}
        {!groups.length && !creating && (
          <div className="rounded-3xl border border-dashed border-[#4A6FA5]/40 bg-white/30 px-4 py-10 text-center">
            <h2 className="font-bold">从第一份旅行清单开始</h2>
            <p className="mt-2 text-sm text-slate-600">
              一键生成行前待办、行李打包和购物伴手礼，或新建自己的分组。
            </p>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              travelers={trip.travelers ?? []}
              hideDone={hideDone}
              update={(next) =>
                onSaveChecklists(groups.map((g) => (g.id === group.id ? next : g)))
              }
              onDelete={() => onSaveChecklists(groups.filter((g) => g.id !== group.id))}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export default ListsView;
