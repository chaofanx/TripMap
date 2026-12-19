import { GlassOption, GlassSelect } from '@/components/glass/select';
import { Button, buttonVariants } from '@/components/glass/button';
import { ConfirmAction } from '@/components/glass/confirm-action';
import { CalendarCheck, Check, Copy, ExternalLink, ImagePlus, Wallet, X } from 'lucide-react';
import { useState } from 'react';
import { Glass } from '@/components/glass/glass';
import { api } from '@/services/http';
import type {
  BookingCategory,
  BookingStatus,
  PlaceItem,
  TripBookingItem,
  TripDay,
  TripPlan,
} from '@/types/trip';
import {
  buildExpensePrefillFromBooking,
  type ExpensePrefill,
  findUnrecordedBookedItems,
  formatMoney,
  isBookingRecordedInExpenses,
  roundMoney,
} from '@/utils/expense';

export interface BookingsViewProps {
  trip: TripPlan;
  onSaveBookings: (bookings: TripBookingItem[]) => void;
  onEditPlace: (place: PlaceItem) => void;
  onOpenFlightManager: () => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onQuickRecordBookings?: (bookings: TripBookingItem[]) => Promise<void>;
  onSelectPlaceOnMap?: (placeId: string) => void;
}

const categories: Record<BookingCategory, string> = {
  hotel: '住宿',
  ticket: '门票',
  restaurant: '餐厅',
  transport: '交通',
  activity: '活动',
  other: '其他',
};
const statuses = {
  pending: { label: '待预订', style: 'bg-amber-100/75 text-amber-900', next: 'booked' },
  booked: { label: '已预订', style: 'bg-emerald-100/75 text-emerald-800', next: 'cancelled' },
  cancelled: { label: '已取消', style: 'bg-slate-200/75 text-slate-600', next: 'pending' },
} as const;
const statusKeys = Object.keys(statuses) as BookingStatus[];
const input = 'tripmap-glass-input w-full min-w-0 rounded-xl px-3 py-2 text-sm';
const action = 'py-1 text-xs font-semibold text-[#4A6FA5] hover:underline';

function webUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    return;
  }
}

function nextDate(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime())) return;
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

type Reminder = Omit<TripBookingItem, 'createdAt' | 'status'>;

function getReminders(trip: TripPlan): Reminder[] {
  const bookings = trip.bookings ?? [];
  const count = Math.max(1, trip.travelersCount || 1);
  const reminders: Reminder[] = [];
  const places = new Map(trip.places.map((p) => [p.id, p]));
  const visits = new Map<string, TripDay>();
  const hotels = new Set<string>();
  for (const day of trip.days) {
    for (const stop of day.stops) {
      if (!visits.has(stop.placeId)) visits.set(stop.placeId, day);
    }
  }

  // A return to the same hotel after a gap needs its own reservation.
  for (let i = 0; i < trip.days.length; i++) {
    const first = trip.days[i];
    const place = first.stayHotelId && places.get(first.stayHotelId);
    if (!place) continue;
    hotels.add(place.id);
    const nights = [first];
    while (trip.days[i + 1]?.stayHotelId === place.id) {
      const current = trip.days[i];
      const next = trip.days[i + 1];
      if (current.date && next.date && nextDate(current.date) !== next.date) break;
      nights.push(next);
      i++;
    }
    const linked = bookings.some(
      (b) =>
        b.placeId === place.id &&
        ((!b.dayId && !b.date) ||
          nights.some((day) => day.id === b.dayId || (day.date && day.date === b.date)))
    );
    if (linked) continue;
    reminders.push({
      id: `stay-${first.id}`,
      title: place.name,
      category: 'hotel',
      date: first.date,
      endDate: nextDate(trip.days[i].date),
      dayId: first.id,
      placeId: place.id,
      cost: roundMoney(place.cost * nights.length),
      note: place.bookingNote,
    });
  }
  for (const place of trip.places) {
    if (
      !place.bookingRequired ||
      hotels.has(place.id) ||
      bookings.some((b) => b.placeId === place.id)
    )
      continue;
    const day = visits.get(place.id);
    const byPlace: Record<PlaceItem['category'], BookingCategory> = {
      hotel: 'hotel',
      food: 'restaurant',
      spot: 'ticket',
      photo: 'activity',
      transport_hub: 'transport',
    };
    reminders.push({
      id: `place-${place.id}`,
      title: place.name,
      category: byPlace[place.category],
      date: day?.date,
      dayId: day?.id,
      placeId: place.id,
      note: place.bookingNote,
      cost: roundMoney(place.cost * (place.category === 'hotel' ? 1 : count)),
    });
  }
  for (const [direction, flight, day] of [
    ['去程', trip.outboundFlight, trip.days[0]],
    ['返程', trip.returnFlight, trip.days.at(-1)],
  ] as const) {
    if (!flight) continue;
    const date = flight.date || day?.date;
    const id = ['transport', direction, flight.flightNo, date].join('-');
    const title = [
      direction,
      flight.flightNo,
      `${flight.depAirport || flight.depCity} → ${flight.arrAirport || flight.arrCity}`,
    ]
      .join(' ')
      .slice(0, 300);
    if (
      bookings.some(
        (b) =>
          b.id === id || (b.category === 'transport' && b.title === title && b.date === date)
      )
    )
      continue;
    reminders.push({
      id,
      title,
      category: 'transport',
      date,
      time: flight.depTime,
      dayId: day?.id,
      provider: flight.airline,
      cost: flight.cost == null ? undefined : roundMoney(flight.cost * count),
      note: [flight.seatInfo, flight.note].filter(Boolean).join(' · '),
    });
  }
  return reminders;
}

async function uploadVoucher(file: File) {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取图片，请重新选择'));
    reader.readAsDataURL(file);
  });
  if (dataUrl.length > 6 * 1024 * 1024) throw new Error('图片过大，请压缩后重试');
  const result = await api.post<{
    ok?: boolean;
    url?: string;
    error?: string;
    message?: string;
  }>('/api/upload', { dataUrl });
  if (!result.ok || !result.data.ok || !result.data.url) {
    throw new Error(result.data.message || result.data.error || '凭证上传失败，请重试');
  }
  return result.data.url;
}

function showDialog(node: HTMLDialogElement | null) {
  node?.showModal();
}

function Vouchers({ images, remove }: { images?: string[]; remove?: (url: string) => void }) {
  const [preview, setPreview] = useState('');
  if (!images?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from(new Set(images)).map((url) => (
        <div key={url} className="relative">
          <button
            type="button"
            className="block cursor-zoom-in"
            onClick={() => setPreview(url)}
          >
            <img
              src={url}
              alt="预订凭证"
              loading="lazy"
              className="size-16 rounded-xl border border-white/70 object-cover"
            />
          </button>
          {remove && (
            <button
              type="button"
              aria-label="移除凭证"
              onClick={() => remove(url)}
              className="absolute -right-1 -top-1 rounded-full bg-slate-800/80 p-1 text-white"
            >
              <X size={13} />
            </button>
          )}
        </div>
      ))}
      {preview && (
        <dialog
          ref={showDialog}
          className="m-auto bg-transparent backdrop:bg-black/70"
          aria-label="预览凭证"
          onCancel={() => setPreview('')}
        >
          <button
            type="button"
            className="block cursor-zoom-out"
            aria-label="关闭预览"
            onClick={() => setPreview('')}
          >
            <img
              src={preview}
              alt="预订凭证大图"
              className="max-h-[88dvh] max-w-[90vw] rounded-xl object-contain"
            />
          </button>
        </dialog>
      )}
    </div>
  );
}

function BookingEditor({
  trip,
  initial,
  alreadyRecorded,
  canSyncExpense,
  close,
  save,
}: {
  trip: TripPlan;
  initial: TripBookingItem;
  alreadyRecorded: boolean;
  canSyncExpense: boolean;
  close: () => void;
  save: (booking: TripBookingItem, syncToExpense: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [syncExpense, setSyncExpense] = useState(!alreadyRecorded);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const update = (patch: Partial<TripBookingItem>) =>
    setDraft((prev) => ({ ...prev, ...patch }));
  const validLink = !draft.url?.trim() || !!webUrl(draft.url);
  const canAutoRecord =
    canSyncExpense &&
    !alreadyRecorded &&
    draft.status === 'booked' &&
    typeof draft.cost === 'number' &&
    draft.cost > 0;

  async function upload(files: File[]) {
    if (uploading || !files.length) return;
    if (files.length + (draft.images?.length || 0) > 50) {
      setError('单笔预订最多可保存 50 张凭证');
      return;
    }
    setError('');
    setUploading(true);
    try {
      for (const file of files) {
        const url = await uploadVoucher(file);
        setDraft((prev) => ({ ...prev, images: [...(prev.images ?? []), url] }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试');
    } finally {
      setUploading(false);
    }
  }

  const field = (
    key: 'title' | 'date' | 'endDate' | 'time' | 'confirmationNo' | 'provider' | 'url',
    label: string,
    type = 'text'
  ) => (
    <label className="min-w-0 space-y-1">
      <span>{label}</span>
      <input
        className={input}
        type={type}
        value={draft[key] ?? ''}
        required={key === 'title'}
        min={key === 'endDate' ? draft.date : undefined}
        maxLength={key === 'url' ? 2048 : key === 'title' ? 300 : 200}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </label>
  );
  return (
    <dialog
      ref={showDialog}
      className="tripmap-dialog"
      aria-label="预订详情"
      onCancel={close}
      style={{ width: 'min(100%, 38rem)', maxWidth: '38rem' }}
    >
      <Glass intensity="thick" className="max-h-[90dvh] overflow-y-auto rounded-3xl">
        <form
          className="space-y-4 p-5 text-xs text-slate-700"
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files).filter((file) =>
              file.type.startsWith('image/')
            );
            if (files.length) {
              e.preventDefault();
              void upload(files);
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!uploading && validLink && draft.title.trim())
              save(
                { ...draft, title: draft.title.trim(), url: draft.url?.trim() },
                canAutoRecord && syncExpense
              );
          }}
        >
          <h2 className="text-base font-bold">{initial.id ? '编辑预订' : '新建预订'}</h2>
          <div className="grid gap-3">
            {field('title', '预订名称（必填）')}
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span>类别</span>
                <GlassSelect
                  className={input}
                  value={draft.category}
                  onValueChange={(nextValue) => update({ category: nextValue as BookingCategory })}
                >
                  {Object.entries(categories).map(([key, label]) => (
                    <GlassOption key={key} value={key}>
                      {label}
                    </GlassOption>
                  ))}
                </GlassSelect>
              </label>
              <label className="space-y-1">
                <span>状态</span>
                <GlassSelect
                  className={input}
                  value={draft.status}
                  onValueChange={(nextValue) => update({ status: nextValue as BookingStatus })}
                >
                  {statusKeys.map((key) => (
                    <GlassOption key={key} value={key}>
                      {statuses[key].label}
                    </GlassOption>
                  ))}
                </GlassSelect>
              </label>
              {field('date', '开始日期', 'date')}
              {field('endDate', '结束日期', 'date')}
              {field('time', '时间', 'time')}
              <label className="min-w-0 space-y-1">
                <span>总费用（元）</span>
                <input
                  type="number"
                  min={0}
                  max={10000000}
                  step="0.01"
                  className={input}
                  value={draft.cost ?? ''}
                  onChange={(e) =>
                    update({ cost: e.target.value ? e.target.valueAsNumber : undefined })
                  }
                />
              </label>
              {field('confirmationNo', '确认号')}
              {field('provider', '预订平台 / 服务商')}
              <label className="min-w-0 space-y-1">
                <span>关联地点</span>
                <GlassSelect
                  className={input}
                  value={draft.placeId || ''}
                  onValueChange={(nextValue) => update({ placeId: nextValue || undefined })}
                >
                  <GlassOption value="">不关联</GlassOption>
                  {trip.places.map((place) => (
                    <GlassOption key={place.id} value={place.id}>
                      {place.name}
                    </GlassOption>
                  ))}
                </GlassSelect>
              </label>
              <label className="min-w-0 space-y-1">
                <span>关联行程</span>
                <GlassSelect
                  className={input}
                  value={draft.dayId || ''}
                  onValueChange={(nextValue) => update({ dayId: nextValue || undefined })}
                >
                  <GlassOption value="">不关联</GlassOption>
                  {trip.days.map((day) => (
                    <GlassOption key={day.id} value={day.id}>
                      第 {day.dayNumber} 天 · {day.date || day.title}
                    </GlassOption>
                  ))}
                </GlassSelect>
              </label>
            </div>
            {field('url', '预订链接', 'url')}
            {!validLink && (
              <p role="alert" className="text-rose-700">
                请输入完整的 HTTP 或 HTTPS 链接
              </p>
            )}
            <label className="space-y-1">
              <span>备注</span>
              <textarea
                className={input}
                maxLength={5000}
                value={draft.note ?? ''}
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label
              className={buttonVariants({ variant: 'secondary', size: 'sm', className: 'focus-within:ring-2' })}
            >
              <ImagePlus size={15} />
              {uploading ? '正在上传…' : '上传凭证'}
              <input
                type="file"
                multiple
                accept="image/*"
                disabled={uploading}
                className="absolute inset-0 w-full cursor-pointer opacity-0"
                onChange={(e) => {
                  void upload(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </label>
            <span>也可以直接粘贴截图</span>
          </div>
          {error && (
            <p role="alert" className="text-rose-700">
              {error}
            </p>
          )}
          <Vouchers
            images={draft.images}
            remove={(url) => update({ images: draft.images?.filter((image) => image !== url) })}
          />
          {canAutoRecord && (
            <label className="flex items-center gap-2 rounded-2xl border border-[#4A6FA5]/20 bg-[#4A6FA5]/[0.06] px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={syncExpense}
                onChange={(e) => setSyncExpense(e.target.checked)}
                className="rounded accent-[#4A6FA5]"
              />
              <span>
                保存后同步计入「费用」实际账单（¥{formatMoney(draft.cost || 0)}
                {trip.travelers?.length ? '，默认全员AA均摊，可随时改付款人' : ''}）
              </span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" type="button" onClick={close}>
              取消
            </Button>
            <Button
              variant="default" size="sm"
              type="submit"
              disabled={uploading || !draft.title.trim() || !validLink}
            >
              保存预订
            </Button>
          </div>
        </form>
      </Glass>
    </dialog>
  );
}

function Confirmation({ number }: { number: string }) {
  const [feedback, setFeedback] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="select-all">确认号 {number}</span>
      <button
        type="button"
        className={action}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(number);
            setFeedback('已复制');
          } catch {
            setFeedback('请手动复制');
          }
        }}
      >
        <Copy className="mr-1 inline" size={13} />
        <span aria-live="polite">{feedback || '复制'}</span>
      </button>
    </div>
  );
}

function schedule(item: Reminder) {
  return [item.date || '日期待定', item.endDate && `至 ${item.endDate}`, item.time]
    .filter(Boolean)
    .join(' ');
}

export const BookingsView = ({
  trip,
  onSaveBookings,
  onEditPlace,
  onOpenFlightManager,
  onOpenAddExpense,
  onQuickRecordBookings,
  onSelectPlaceOnMap,
}: BookingsViewProps) => {
  const [status, setStatus] = useState<BookingStatus | 'all'>('all');
  const [category, setCategory] = useState<BookingCategory | 'all'>('all');
  const [editing, setEditing] = useState<TripBookingItem | null>(null);
  const [syncingBookings, setSyncingBookings] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const bookings = trip.bookings ?? [];
  const expenses = trip.expenses ?? [];
  const reminders = getReminders(trip);
  const unrecordedBooked = findUnrecordedBookedItems(trip);
  const unrecordedTotal = unrecordedBooked.reduce(
    (sum, b) => sum + (b.cost || 0),
    0
  );
  const total = bookings.reduce(
    (sum, b) => (b.status === 'cancelled' ? sum : sum + (b.cost || 0)),
    0
  );
  const visible = bookings.filter(
    (b) =>
      (status === 'all' || b.status === status) &&
      (category === 'all' || b.category === category)
  );
  const places = new Map(trip.places.map((p) => [p.id, p]));

  async function syncToLedger(items: TripBookingItem[]) {
    if (!onQuickRecordBookings || items.length === 0 || syncingBookings) return;
    setSyncingBookings(true);
    setSyncMessage('');
    try {
      await onQuickRecordBookings(items);
      setSyncMessage(`已将 ${items.length} 笔预订费用计入「费用」账单`);
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : '同步入账失败，请重试');
    } finally {
      setSyncingBookings(false);
    }
  }

  function save(item: TripBookingItem, syncToExpense = false) {
    const exists = bookings.some((b) => b.id === item.id);
    const savedItem: TripBookingItem = exists
      ? item
      : { ...item, id: item.id || crypto.randomUUID() };
    onSaveBookings(
      exists
        ? bookings.map((b) => (b.id === savedItem.id ? savedItem : b))
        : [savedItem, ...bookings]
    );
    if (!exists) {
      setStatus('all');
      setCategory('all');
    }
    setEditing(null);
    if (syncToExpense && savedItem.status === 'booked' && (savedItem.cost || 0) > 0) {
      void syncToLedger([savedItem]);
    }
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto text-sm text-slate-800">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <CalendarCheck className="text-[#4A6FA5]" />
            行程预订
          </h1>
          <Button
            variant="default" size="sm"
            type="button"
            onClick={() =>
              setEditing({
                id: '',
                title: '',
                category: category === 'all' ? 'hotel' : category,
                status: 'pending',
                createdAt: Date.now(),
              })
            }
          >
            + 新建预订
          </Button>
        </div>
        <Glass className="flex flex-wrap items-center gap-3 rounded-3xl p-4">
          {statusKeys.map((key) => (
            <span
              className={`rounded-full px-3 py-2 text-xs font-semibold ${statuses[key].style}`}
              key={key}
            >
              {statuses[key].label} · {bookings.filter((b) => b.status === key).length}
            </span>
          ))}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {unrecordedBooked.length > 0 && onQuickRecordBookings && (
              <Button variant="tinted" size="custom"
                type="button"
                disabled={syncingBookings}
                onClick={() => void syncToLedger(unrecordedBooked)}
                className="px-3 py-1.5 text-xs font-semibold gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Wallet size={13} />
                {syncingBookings
                  ? '正在同步入账…'
                  : `同步 ${unrecordedBooked.length} 笔已订费用入账 (¥${formatMoney(unrecordedTotal)})`}
              </Button>
            )}
            <div className="text-xs text-slate-500">
              预订总额（不含已取消）{' '}
              <strong className="text-lg text-[#2C4A76]">¥{formatMoney(total)}</strong>
            </div>
          </div>
          {syncMessage && (
            <p role="status" className="w-full text-xs text-[#2C4A76] font-medium">
              {syncMessage}
            </p>
          )}
        </Glass>
        {reminders.length > 0 && (
          <Glass className="space-y-3 rounded-3xl p-4">
            <h2 className="font-bold text-[#2C4A76]">行程待跟进预订 · {reminders.length}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {reminders.map((item) => {
                const place = item.placeId && places.get(item.placeId);
                return (
                  <div
                    key={item.id}
                    className="flex min-w-0 flex-col gap-2 rounded-2xl border border-white/70 bg-white/45 p-3 wrap-anywhere"
                  >
                    <strong>
                      {categories[item.category]} · {item.title}
                    </strong>
                    <p className="text-xs text-slate-600">
                      {schedule(item)} {item.cost != null && ` · ¥${formatMoney(item.cost)}`}
                    </p>
                    {item.note && (
                      <p className="line-clamp-2 text-xs text-slate-500">{item.note}</p>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-3">
                      <Button variant="tinted" size="custom"
                        className="px-3 py-2 text-xs font-semibold"
                        type="button"
                        onClick={() =>
                          save({
                            ...item,
                            id: place ? crypto.randomUUID() : item.id,
                            title: item.title.slice(0, 300),
                            status: 'pending',
                            createdAt: Date.now(),
                          })
                        }
                      >
                        转为正式预订
                      </Button>
                      {place ? (
                        <>
                          <button
                            className={action}
                            type="button"
                            onClick={() => onEditPlace(place)}
                          >
                            编辑地点
                          </button>
                          {onSelectPlaceOnMap && (
                            <button
                              className={action}
                              type="button"
                              onClick={() => onSelectPlaceOnMap(place.id)}
                            >
                              在地图查看
                            </button>
                          )}
                        </>
                      ) : (
                        <button className={action} type="button" onClick={onOpenFlightManager}>
                          管理往返大交通
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Glass>
        )}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-base font-bold">正式预订清单 · {visible.length}</h2>
            <GlassSelect
              aria-label="筛选预订状态"
              className="tripmap-glass-input rounded-full px-3 py-2 text-xs"
              value={status}
              onValueChange={(nextValue) => setStatus(nextValue as typeof status)}
            >
              <GlassOption value="all">全部状态</GlassOption>
              {statusKeys.map((key) => (
                <GlassOption key={key} value={key}>
                  {statuses[key].label}
                </GlassOption>
              ))}
            </GlassSelect>
            <GlassSelect
              aria-label="筛选预订类别"
              className="tripmap-glass-input rounded-full px-3 py-2 text-xs"
              value={category}
              onValueChange={(nextValue) => setCategory(nextValue as typeof category)}
            >
              <GlassOption value="all">全部类别</GlassOption>
              {Object.entries(categories).map(([key, label]) => (
                <GlassOption key={key} value={key}>
                  {label}
                </GlassOption>
              ))}
            </GlassSelect>
          </div>
          {!visible.length && (
            <p className="rounded-2xl border border-dashed border-slate-400/50 p-8 text-center text-slate-500">
              {bookings.length
                ? '没有符合筛选条件的预订'
                : '暂无预订，可新建预订或从行程中转入。'}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {visible.map((item) => {
              const current = statuses[item.status];
              const link = webUrl(item.url);
              const place = item.placeId && places.get(item.placeId);
              const day = trip.days.find((d) => d.id === item.dayId);
              return (
                <Glass
                  key={item.id}
                  className="flex min-w-0 flex-col gap-3 rounded-3xl p-5 wrap-anywhere"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-[#4A6FA5]/10 px-2 py-1 text-xs text-[#2C4A76]">
                      {categories[item.category]}
                    </span>
                    <h3 className="font-bold">{item.title}</h3>
                    <button
                      type="button"
                      title={`切换为${statuses[current.next].label}`}
                      className={
                        `ml-auto rounded-full px-3 py-1 text-xs font-semibold ${current.style}`
                      }
                      onClick={() => save({ ...item, status: current.next })}
                    >
                      {current.label}
                    </button>
                  </div>
                  <div className="space-y-1 text-xs text-slate-600">
                    <p>
                      {schedule(item)} {day && ` · 第 ${day.dayNumber} 天`}
                    </p>
                    {place && <p>{place.name}</p>}
                    {item.provider && <p>服务商 · {item.provider}</p>}
                    {item.confirmationNo && (
                      <Confirmation key={item.confirmationNo} number={item.confirmationNo} />
                    )}
                    {link && (
                      <a
                        href={link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={action}
                      >
                        打开预订链接 <ExternalLink size={12} className="inline" />
                      </a>
                    )}
                  </div>
                  {item.note && (
                    <p className="whitespace-pre-wrap text-xs text-slate-600">{item.note}</p>
                  )}
                  <Vouchers images={item.images} />
                  <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-slate-900/5 pt-3">
                    <strong className="mr-auto">
                      {item.cost == null ? '费用待定' : `¥${formatMoney(item.cost)}`}
                    </strong>
                    <button className={action} type="button" onClick={() => setEditing(item)}>
                      编辑
                    </button>
                    <ConfirmAction
                      title="删除预订"
                      description={`确定删除预订「${item.title}」？`}
                      action="删除"
                      onConfirm={() => onSaveBookings(bookings.filter((b) => b.id !== item.id))}
                    >
                      <button type="button" className="py-1 text-xs text-rose-700">删除</button>
                    </ConfirmAction>
                    {isBookingRecordedInExpenses(item, expenses) ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1.5 text-xs font-semibold text-emerald-700">
                        <Check size={13} /> 已计入账单
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant={item.status === 'booked' && (item.cost || 0) > 0 ? 'tinted' : 'secondary'} size="sm"
                        onClick={() =>
                          onOpenAddExpense(buildExpensePrefillFromBooking(item, trip))
                        }
                      >
                        记入账单
                      </Button>
                    )}
                  </div>
                </Glass>
              );
            })}
          </div>
        </section>
        {editing && (
          <BookingEditor
            trip={trip}
            initial={editing}
            alreadyRecorded={
              Boolean(editing.id) &&
              isBookingRecordedInExpenses(editing, expenses)
            }
            canSyncExpense={Boolean(onQuickRecordBookings)}
            close={() => setEditing(null)}
            save={save}
          />
        )}
      </div>
    </div>
  );
};

export default BookingsView;
