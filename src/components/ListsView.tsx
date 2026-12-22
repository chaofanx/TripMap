import { generateChecklist, isLlmConfigured, type ChecklistPrefs, type ChecklistSuggestion } from '@/services/llmService';
import { additionItemKey, appendChecklist, checklistAdditions, filterChecklistAdditions } from '@/utils/checklist';
import { Button, Checkbox, Input, Surface } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Check, ClipboardList, ListChecks, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';
import { tripSeason } from '@/utils/season';
import type {
  AmapConfig,
  TripChecklistGroup,
  TripChecklistItem,
  TripPlan,
  TripTraveler,
} from '@/types/trip';

export interface ListsViewProps {
  config: AmapConfig;
  trip: TripPlan;
  currentUserId?: string;
  onToggleChecklistItem: (groupId: string, itemId: string, done: boolean) => void;
  onSaveChecklists: (groups: TripChecklistGroup[]) => void;
  weatherByDate?: Record<string, DayWeatherSummary>;
}

const PREF_OPTIONS = {
  companions: ['带老人', '带儿童', '带婴幼儿', '孕期', '带宠物'],
  activities: ['城市观光', '徒步爬山', '海边玩水', '高原雪山', '冰雪滑雪', '拍照出片', '泡温泉', '露营'],
  needs: ['怕冷', '怕热', '易晕车晕机', '过敏体质', '慢性病常备药', '戴隐形眼镜', '生理期'],
} as const;
const PACKING_OPTIONS = ['轻装出行', '适中', '周全备齐'];

function PrefChips({ legend, options, selected, onChange }: {
  legend: string;
  options: readonly string[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-semibold text-[#5f6672]">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(option => {
          const checked = selected.includes(option);
          return (
            <Button key={option} size="sm" type="button" variant="secondary" aria-pressed={checked}
              className={`h-auto min-w-0 gap-1 rounded-full px-2.5 py-1 text-xs ${
                checked ? 'border-transparent bg-accent/10 text-accent-soft-foreground hover:bg-accent/15' : ''
              }`}
              onPress={() => onChange(checked ? selected.filter(s => s !== option) : [...selected, option])}>
              {checked && <Check size={12} className="shrink-0" />}
              {option}
            </Button>
          );
        })}
      </div>
    </fieldset>
  );
}

const input = 'min-w-0 text-sm';
const remove =
  'shrink-0 rounded-full p-1.5 text-[#5f6672] hover:bg-danger-soft hover:text-danger';

function newItem(text: string, quantity?: string, assigneeId?: string): TripChecklistItem {
  return {
    id: crypto.randomUUID(),
    text,
    done: false,
    quantity,
    ...(assigneeId ? { assigneeId } : {}),
  };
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
      <Button variant="ghost" size="sm"
        type="button"
        aria-label={`${label} ${value}`}
        className={
          'min-w-0 h-auto flex-1 rounded-lg px-1 py-1.5 whitespace-normal text-left wrap-anywhere hover:bg-surface-secondary ' +
          (done ? 'text-[#5f6672] line-through' : '')
        }
        onPress={() => setEditing(true)}
      >
        {value}
      </Button>
    );
  return (
    <Input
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
  myTravelerId,
  hideDone,
  onlyMine,
  update,
  onToggleChecklistItem,
  onDelete,
}: {
  group: TripChecklistGroup;
  travelers: TripTraveler[];
  myTravelerId?: string;
  hideDone: boolean;
  onlyMine: boolean;
  onToggleChecklistItem: ListsViewProps['onToggleChecklistItem'];
  update: (group: TripChecklistGroup) => void;
  onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const textInput = useRef<HTMLInputElement>(null);
  const scopedItems = onlyMine && myTravelerId
    ? group.items.filter((item) => item.assigneeId === myTravelerId)
    : group.items;
  const done = scopedItems.filter((item) => item.done).length;
  const visible = scopedItems.filter((item) => !hideDone || !item.done);
  const full = group.items.length >= 500;
  function patch(id: string, change: Partial<TripChecklistItem>) {
    update({
      ...group,
      items: group.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
    });
  }

  return (
    <Surface className="shadow-surface min-w-0 space-y-3 rounded-3xl p-4">
      <div className="flex items-center gap-2 font-semibold">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-secondary text-lg">
          {group.icon || <ClipboardList size={18} className="text-accent" />}
        </span>
        <EditableText
          value={group.title}
          label="编辑分组名称"
          save={(title) => update({ ...group, title })}
        />
        <span
          className={
            'rounded-full px-2 py-1 text-xs tabular-nums ' +
            (done && done === scopedItems.length
              ? 'bg-emerald-500/10 text-emerald-700'
              : 'bg-accent/10 text-accent-soft-foreground')
          }
        >
          {done}/{scopedItems.length}
        </span>
        <Button variant="ghost" size="sm"
          type="button"
          className={remove}
          aria-label={`删除分组 ${group.title}`}
          onPress={() => setConfirm(true)}
        >
          <Trash2 size={16} />
        </Button>
      </div>
      {confirm && (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl bg-danger-soft p-2 text-xs text-danger-soft-foreground">
          <span className="mr-auto">删除分组及全部条目？</span>
          <Button variant="ghost" size="sm"
            type="button"
            className="p-1 text-[#5f6672] min-w-0"
            onPress={() => setConfirm(false)}
          >
            取消
          </Button>
          <Button variant="danger" size="sm"
            type="button"
            className="px-2 py-1 min-w-0"
            onPress={onDelete}
          >
            确认删除
          </Button>
        </div>
      )}
      <ul className="divide-y divide-slate-900/5">
        {visible.map((item) => {
          const assignee = travelers.find((t) => t.id === item.assigneeId);
          return (
            <li key={item.id} className="flex items-center gap-1.5 py-1.5">
              <Checkbox className="relative grid size-7 shrink-0 cursor-pointer place-items-center"
                isSelected={item.done}
                aria-label={item.text}
                onChange={selected => onToggleChecklistItem(group.id, item.id, selected)}
              >
                <Checkbox.Content>
                  <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                </Checkbox.Content>
              </Checkbox>
              <EditableText
                value={item.text}
                label="编辑条目"
                done={item.done}
                save={(text) => patch(item.id, { text })}
              />
              {item.quantity && (
                <span
                  title={item.quantity}
                  className="max-w-14 truncate rounded-md bg-surface-secondary px-1 text-xs text-[#5f6672]"
                >
                  ×{item.quantity}
                </span>
              )}
              {travelers.length > 0 && (
                <TripSelect
                  className="w-28 shrink-0 text-xs"
                  aria-label={`${item.text}的负责人`}
                  value={assignee?.id ?? ''}
                  style={{ borderColor: assignee?.color }}
                  onValueChange={(nextValue) => patch(item.id, { assigneeId: nextValue || undefined })}
                >
                  <Option value="">未分配</Option>
                  {travelers.map((t) => (
                    <Option key={t.id} value={t.id}>
                      {t.name}{myTravelerId && t.id === myTravelerId ? ' (我)' : ''}
                    </Option>
                  ))}
                </TripSelect>
              )}
              <Button variant="ghost" size="sm"
                type="button"
                className={remove}
                aria-label={`删除条目 ${item.text}`}
                onPress={() =>
                  update({ ...group, items: group.items.filter((i) => i.id !== item.id) })
                }
              >
                <X size={15} />
              </Button>
            </li>
          );
        })}
      </ul>
      {!visible.length && (
        <p className="py-2 text-center text-xs text-[#5f6672]">
          {onlyMine
            ? done
              ? '本组指派给我的条目已全部完成'
              : '本组暂无指派给我的条目'
            : done
            ? '本组已全部完成'
            : '还没有条目'}
        </p>
      )}
      {full ? (
        <p className="text-xs text-[#5f6672]">本组已达 500 项上限</p>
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
            update({
              ...group,
              items: [
                ...group.items,
                newItem(text, quantity || undefined, onlyMine ? myTravelerId : undefined),
              ],
            });
            form.reset();
            textInput.current?.focus();
          }}
        >
          <Input
            ref={textInput}
            name="text"
            required
            maxLength={500}
            aria-label={`${group.title}添加条目`}
            className={`${input} flex-1`}
            placeholder="添加条目..."
          />
          <Input
            name="quantity"
            maxLength={100}
            aria-label="数量"
            className={`${input} w-16`}
            placeholder="数量"
          />
          <Button variant="primary" size="sm"
            type="submit"
            aria-label="添加条目"
          >
            <Plus size={16} />
          </Button>
        </form>
      )}
    </Surface>
  );
}

function Checklist({ trip, config, currentUserId, onSaveChecklists, onToggleChecklistItem, weatherByDate }: ListsViewProps) {
  const [hideDone, setHideDone] = useState(false);
  const [onlyMine, setOnlyMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const travelers = trip.travelers ?? [];
  const myTraveler = currentUserId
    ? travelers.find((t) => t.userId === currentUserId)
    : undefined;
  const effectiveOnlyMine = Boolean(onlyMine && myTraveler);
  const groups = trip.checklists ?? [];
  const allItems = groups.flatMap((group) => group.items);
  const myItemsCount = myTraveler
    ? allItems.filter((item) => item.assigneeId === myTraveler.id).length
    : 0;
  const items = effectiveOnlyMine && myTraveler
    ? allItems.filter((item) => item.assigneeId === myTraveler.id)
    : allItems;
  const done = items.filter((item) => item.done).length;
  const percent = items.length ? Math.round((done / items.length) * 100) : 0;
  const full = groups.length >= 100;
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState<ChecklistSuggestion[]>();
  const [summary, setSummary] = useState<string>();
  const [prefs, setPrefs] = useState<ChecklistPrefs>(() => ({
    departureCity: trip.departureCity ?? '', companions: [], activities: [], needs: [], packing: '适中', notes: '',
  }));
  const [editingPrefs, setEditingPrefs] = useState(false);
  const season = tripSeason(trip);
  const destinations = (trip.cities?.length ? trip.cities : [trip.city]).join('、');
  const forecasts = Object.values(weatherByDate ?? {});
  const [deselected, setDeselected] = useState<Set<string>>(() => new Set());
  const additions = suggestions ? checklistAdditions(groups, suggestions) : [];
  const totalCount = additions.reduce((sum, g) => sum + g.items.length, 0);
  const selectedAdditions = filterChecklistAdditions(additions, deselected);
  const selectedCount = selectedAdditions.reduce((sum, g) => sum + g.items.length, 0);

  const toggleItem = (groupTitle: string, itemText: string) => {
    const id = additionItemKey(groupTitle, itemText);
    setDeselected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroup = (groupTitle: string, groupItems: string[], selectAll: boolean) => {
    setDeselected(prev => {
      const next = new Set(prev);
      for (const item of groupItems) {
        const id = additionItemKey(groupTitle, item);
        if (selectAll) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const toggleAllSuggestions = () => {
    if (selectedCount === totalCount) {
      setDeselected(new Set(additions.flatMap(g => g.items.map(item => additionItemKey(g.title, item)))));
    } else {
      setDeselected(new Set());
    }
  };

  function openPrefs() {
    setError('');
    if (!isLlmConfigured(config)) {
      setError('AI 功能尚未开启，请联系管理员开启此功能。');
      return;
    }
    setSuggestions(undefined);
    setEditingPrefs(true);
  }

  async function generate() {
    setError('');
    setGenerating(true);
    try {
      const result = await generateChecklist(trip, {
        prefs: { ...prefs, departureCity: prefs.departureCity.trim(), notes: prefs.notes.trim() },
        weather: weatherByDate,
      });
      setSuggestions(result.groups);
      setSummary(result.summary);
      setDeselected(new Set());
      setEditingPrefs(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '清单生成失败，请重试');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto text-sm text-[#16181d]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto flex items-center gap-2 text-xl font-bold">
            <ListChecks className="text-accent" />
            旅行清单
          </h1>
          <Button variant="secondary" size="sm"
            type="button"
            className="gap-1 text-xs"
            isDisabled={editingPrefs || Boolean(suggestions)}
            onPress={openPrefs}
          >
            <Sparkles size={14} />
            AI 生成推荐清单
          </Button>
          <Button
            type="button"
            variant="primary" size="sm"
            isDisabled={full}
            onPress={() => setCreating(true)}
          >
            + 新建分组
          </Button>
        </div>
        {error && <p role="alert" className="text-danger">{error}</p>}
        {editingPrefs && (
          <Surface className="shadow-surface space-y-4 rounded-3xl p-5">
            <div className="space-y-1">
              <h2 className="font-semibold">先确认出行偏好</h2>
              <p className="text-xs text-[#5f6672] wrap-anywhere">
                {prefs.departureCity.trim() || '出发地未填'} → {destinations}
                {season && ` · ${season.start.slice(5)} 至 ${season.end.slice(5)}`}
                {season?.current && ` · 节气 ${[season.current, ...season.within].map(t => t.name).join(' → ')}`}
                {forecasts.length > 0 && ` · 已获取 ${forecasts.length} 天天气预报`}
              </p>
              <p className="text-xs text-[#5f6672]">AI 会对比两地时令、节气与气候差异，并按下面的偏好取舍条目。</p>
            </div>
            <Input className={`${input} w-full sm:w-64`} aria-label="出发地" placeholder="出发地，用于对比两地气候"
              maxLength={40} value={prefs.departureCity}
              onChange={e => setPrefs(p => ({ ...p, departureCity: e.target.value }))} />
            <PrefChips legend="同行人群" options={PREF_OPTIONS.companions} selected={prefs.companions}
              onChange={companions => setPrefs(p => ({ ...p, companions }))} />
            <PrefChips legend="活动类型" options={PREF_OPTIONS.activities} selected={prefs.activities}
              onChange={activities => setPrefs(p => ({ ...p, activities }))} />
            <PrefChips legend="身体与特殊需求" options={PREF_OPTIONS.needs} selected={prefs.needs}
              onChange={needs => setPrefs(p => ({ ...p, needs }))} />
            <PrefChips legend="行李风格" options={PACKING_OPTIONS} selected={[prefs.packing]}
              onChange={next => setPrefs(p => ({ ...p, packing: next.at(-1) ?? p.packing }))} />
            <Input className={`${input} w-full`} aria-label="补充说明" placeholder="补充说明，如：只带登机箱、要穿正装出席婚礼"
              maxLength={200} value={prefs.notes}
              onChange={e => setPrefs(p => ({ ...p, notes: e.target.value }))} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" type="button" isDisabled={generating}
                onPress={() => setEditingPrefs(false)}>取消</Button>
              <Button size="sm" variant="primary" type="button" isDisabled={generating} onPress={generate}>
                <Sparkles size={14} />
                {generating ? '正在生成…' : '生成推荐清单'}
              </Button>
            </div>
          </Surface>
        )}
        {suggestions && (
          <Surface className="shadow-surface space-y-3 rounded-3xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">
                推荐清单预览
                {totalCount > 0 && (
                  <span className="ml-2 text-xs font-normal text-[#5f6672] tabular-nums">
                    已选 {selectedCount} / {totalCount} 项
                  </span>
                )}
              </h2>
              {totalCount > 0 && (
                <Button size="sm" variant="ghost" type="button" className="text-xs text-accent"
                  onPress={toggleAllSuggestions}>
                  {selectedCount === totalCount ? '全不选' : '全选'}
                </Button>
              )}
            </div>
            {summary && <p className="text-xs text-[#5f6672] wrap-anywhere">🌤️ {summary}</p>}
            {additions.map(group => {
              const groupSelected = group.items.filter(
                item => !deselected.has(additionItemKey(group.title, item))
              ).length;
              const allChecked = groupSelected === group.items.length;
              return (
                <div key={group.title} className="space-y-2 rounded-xl bg-surface-secondary p-3 wrap-anywhere">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">
                      {group.icon} {group.title}
                      <span className="ml-1.5 text-xs font-normal text-[#5f6672] tabular-nums">
                        {groupSelected}/{group.items.length}
                      </span>
                    </h3>
                    <Button size="sm" variant="ghost" type="button"
                      className="h-auto px-2 py-0.5 text-xs text-[#5f6672] hover:text-[#16181d]"
                      onPress={() => toggleGroup(group.title, group.items, !allChecked)}>
                      {allChecked ? '取消本组' : '全选本组'}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.items.map(item => {
                      const checked = !deselected.has(additionItemKey(group.title, item));
                      return (
                        <Button key={item} size="sm" type="button"
                          variant="secondary"
                          aria-pressed={checked}
                          className={`h-auto min-w-0 gap-1 rounded-full px-2.5 py-1 text-xs whitespace-normal text-left ${
                            checked ? 'border-transparent bg-accent/10 text-accent-soft-foreground hover:bg-accent/15' : 'opacity-55 line-through'
                          }`}
                          onPress={() => toggleItem(group.title, item)}>
                          {checked && <Check size={12} className="shrink-0" />}
                          <span>{item}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <p className="text-xs text-[#5f6672]" aria-live="polite">
              {totalCount
                ? '已自动排除重复项，可点击单项取消不需要的条目；确认后追加，保留原有勾选和指派。'
                : '没有可追加的条目，推荐项已存在或分组已满。'}
            </p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" type="button" className="mr-auto" onPress={openPrefs}>调整偏好重新生成</Button>
              <Button size="sm" variant="secondary" type="button" onPress={() => {
                setSuggestions(undefined);
                setDeselected(new Set());
              }}>取消</Button>
              <Button size="sm" variant="primary" type="button" isDisabled={!selectedCount} onPress={() => {
                onSaveChecklists(appendChecklist(groups, selectedAdditions));
                setOnlyMine(false);
                setSuggestions(undefined);
                setDeselected(new Set());
              }}>确认追加 {selectedCount} 项</Button>
            </div>
          </Surface>
        )}
        <Surface className="shadow-surface space-y-3 rounded-3xl p-5">
          <div className="flex flex-wrap items-center gap-3">
            <strong className="text-xl text-[#16181d] tabular-nums">{percent}%</strong>
            <span className="text-xs text-[#5f6672]">
              {effectiveOnlyMine ? '指派给我：' : ''}已完成 {done} / {items.length} 项
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              {myTraveler && (
                <Checkbox className="flex cursor-pointer items-center gap-2 text-xs"
                  isSelected={onlyMine}
                  onChange={selected => setOnlyMine(selected)}
                >
                  <Checkbox.Content>
                    <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                    只看指派给我的 ({myItemsCount})
                  </Checkbox.Content>
                </Checkbox>
              )}
              <Checkbox className="flex cursor-pointer items-center gap-2 text-xs"
                isSelected={hideDone}
                onChange={selected => setHideDone(selected)}
              >
                <Checkbox.Content>
                  <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                  隐藏已完成
                </Checkbox.Content>
              </Checkbox>
            </div>
          </div>
          <progress
            aria-label="清单完成进度"
            value={done}
            max={items.length || 1}
            className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-[#e8ebf0] [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent accent-accent"
          />
        </Surface>
        {creating && !full && (
          <Surface className="shadow-surface rounded-2xl p-4">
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
              <TripSelect name="icon" defaultValue="📋" aria-label="分组图标" className={input}>
                {['📋', '🗓️', '🧳', '🛍️', '📷', '🎒', '💊', '🍜'].map((icon) => (
                  <Option key={icon} value={icon}>{icon}</Option>
                ))}
              </TripSelect>
              <Input
                className={`${input} flex-1`}
                name="title"
                aria-label="分组名称"
                placeholder="分组名称"
                maxLength={200}
                required
                pattern=".*\S.*"
              />
              <Button variant="ghost" size="sm"
                type="button"
                className="px-2 py-1 text-xs min-w-0"
                onPress={() => setCreating(false)}
              >
                取消
              </Button>
              <Button variant="primary" size="sm" type="submit">
                创建分组
              </Button>
            </form>
          </Surface>
        )}
        {full && <p className="text-xs text-[#5f6672]">已达 100 个分组上限</p>}
        {!groups.length && !creating && !suggestions && !editingPrefs && (
          <div className="rounded-3xl border border-dashed border-slate-400/50 px-4 py-10 text-center">
            <h2 className="font-semibold">从第一份旅行清单开始</h2>
            <p className="mt-2 text-sm text-[#5f6672]">
              根据行程生成推荐清单，预览后添加，或新建自己的分组。
            </p>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              travelers={travelers}
              myTravelerId={myTraveler?.id}
              hideDone={hideDone}
              onlyMine={effectiveOnlyMine}
              onToggleChecklistItem={onToggleChecklistItem}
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
}

export const ListsView = (props: ListsViewProps) => <Checklist key={props.trip.id} {...props} />;

export default ListsView;
