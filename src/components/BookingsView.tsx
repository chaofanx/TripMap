'use client';

import { Button, Checkbox, Chip, Input, Surface, TextArea, ToggleButton } from '@heroui/react';
import { Modal } from './ui/Modal';
import { Segments } from '@/components/ui/ChoiceGroup';
import { Option, TripSelect } from '@/components/ui/Select';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { TripDateField, TripDateTimeField, TripTimeField } from '@/components/ui/ScheduleFields';
import { ImagePreview } from '@/components/ImagePreview';
import { HotelComparisonView } from '@/components/HotelComparisonView';
import { BedDouble, CalendarCheck, Check, Copy, ExternalLink, ImagePlus, Wallet, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { downloadBookingIcs, formatRemindCountdown, inferBookingRemindAt } from '@/utils/ics';
import { uploadGuideImage } from '@/services/mapService';
import { copyTextToClipboard } from '@/utils/clipboard';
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
  recordedBookingIds,
  roundMoney,
} from '@/utils/expense';

export interface BookingsViewProps {
  trip: TripPlan;
  initialSubView?: 'bookings' | 'hotels';
  onChangeSubView?: (sub: 'bookings' | 'hotels') => void;
  onSaveBookings: (bookings: TripBookingItem[]) => void;
  onUpdateDayMeta?: (dayId: string, patch: Partial<Pick<TripDay, 'stayHotelId'>>) => void;
  onToggleHotelCircle?: (placeId: string, km: number) => void;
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
  pending: { label: '待预订', style: 'bg-warning-soft text-warning-soft-foreground', next: 'booked' },
  booked: { label: '已预订', style: 'bg-success-soft text-success-soft-foreground', next: 'cancelled' },
  cancelled: { label: '已取消', style: 'bg-surface-tertiary text-muted', next: 'pending' },
} as const;
const statusKeys = Object.keys(statuses) as BookingStatus[];
const input = 'w-full min-w-0 text-sm';
const action = 'py-1 text-xs font-semibold text-accent hover:underline';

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

function Vouchers({ images, remove }: { images?: string[]; remove?: (url: string) => void }) {
  const [preview, setPreview] = useState('');
  if (!images?.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {Array.from(new Set(images)).map((url) => (
        <div key={url} className="relative">
          <Button variant="ghost" size="sm"
            type="button"
            className="block h-auto min-w-0 p-0 rounded-xl cursor-zoom-in"
            onPress={() => setPreview(url)}
          >
            <img
              src={url}
              alt="预订凭证"
              loading="lazy"
              className="size-16 rounded-xl border border-separator object-cover"
            />
          </Button>
          {remove && (
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              aria-label="移除凭证"
              onPress={() => remove(url)}
              className="absolute -right-1 -top-1 bg-black/70 p-1 text-white min-w-0"
            >
              <X className="size-[13px] shrink-0" />
            </Button>
          )}
        </div>
      ))}
      {preview && <ImagePreview src={preview} onDismiss={() => setPreview('')} />}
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
  const [draft, setDraft] = useState(() => ({
    ...initial,
    remindAt: initial.remindAt ?? inferBookingRemindAt(initial.date, initial.note),
  }));
  const [syncExpense, setSyncExpense] = useState(!alreadyRecorded);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const update = (patch: Partial<TripBookingItem>) =>
    setDraft(prev => {
      const next = { ...prev, ...patch };
      if (('date' in patch || 'note' in patch) && prev.remindAt === inferBookingRemindAt(prev.date, prev.note)) {
        next.remindAt = inferBookingRemindAt(next.date, next.note);
      }
      return next;
    });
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
        const url = await uploadGuideImage(file);
        setDraft((prev) => ({ ...prev, images: [...(prev.images ?? []), url] }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试');
    } finally {
      setUploading(false);
    }
  }

  const field = (
    key: 'title' | 'confirmationNo' | 'provider' | 'url',
    label: string,
    type = 'text'
  ) => (
    <label htmlFor={`booking-${key}`} className="min-w-0 space-y-1">
      <span>{label}</span>
      <Input
        id={`booking-${key}`}
        className={input}
        type={type}
        value={draft[key] ?? ''}
        required={key === 'title'}
        maxLength={key === 'url' ? 2048 : key === 'title' ? 300 : 200}
        onChange={(e) => update({ [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Modal title={initial.id ? '编辑预订' : '新建预订'} onDismiss={close} className="w-full max-w-[38rem]">
      <form
        className="flex flex-col flex-1 min-h-0"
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
        <Modal.Header
          icon={
            <span className="size-8 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
              <CalendarCheck className="size-4" />
            </span>
          }
          title={initial.id ? '编辑预订' : '新建预订'}
          onClose={close}
          closeLabel="关闭预订编辑"
        />
        <Modal.Body className="space-y-4 p-5 text-xs text-ink-secondary">
          <div className="grid gap-3">
            {field('title', '预订名称（必填）')}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <span>类别</span>
                <TripSelect aria-label="类别"
                  className={input}
                  value={draft.category}
                  onValueChange={(nextValue) => update({ category: nextValue as BookingCategory })}
                >
                  {Object.entries(categories).map(([key, label]) => (
                    <Option key={key} value={key}>
                      {label}
                    </Option>
                  ))}
                </TripSelect>
              </div>
              <div className="space-y-1">
                <span>状态</span>
                <TripSelect aria-label="状态"
                  className={input}
                  value={draft.status}
                  onValueChange={(nextValue) => update({ status: nextValue as BookingStatus })}
                >
                  {statusKeys.map((key) => (
                    <Option key={key} value={key}>
                      {statuses[key].label}
                    </Option>
                  ))}
                </TripSelect>
              </div>
              <div className="min-w-0 space-y-1">
                <span>开始日期</span>
                <TripDateField
                  label="开始日期"
                  value={draft.date}
                  onChange={(date) => update({ date })}
                  className="w-full"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <span>结束日期</span>
                <TripDateField
                  label="结束日期"
                  value={draft.endDate}
                  min={draft.date}
                  onChange={(endDate) => update({ endDate })}
                  className="w-full"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <span>时间</span>
                <TripTimeField
                  label="时间"
                  value={draft.time}
                  onChange={(time) => update({ time })}
                  className="w-full text-xs"
                />
              </div>
              <label htmlFor="booking-cost" className="min-w-0 space-y-1">
                <span>总费用（元）</span>
                <Input id="booking-cost"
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
              <div className="min-w-0 space-y-1">
                <span>关联地点</span>
                <TripSelect aria-label="关联地点"
                  className={input}
                  value={draft.placeId || ''}
                  onValueChange={(nextValue) => update({ placeId: nextValue || undefined })}
                >
                  <Option value="">不关联</Option>
                  {trip.places.map((place) => (
                    <Option key={place.id} value={place.id}>
                      {place.name}
                    </Option>
                  ))}
                </TripSelect>
              </div>
              <div className="min-w-0 space-y-1">
                <span>关联行程</span>
                <TripSelect aria-label="关联行程"
                  className={input}
                  value={draft.dayId || ''}
                  onValueChange={(nextValue) => update({ dayId: nextValue || undefined })}
                >
                  <Option value="">不关联</Option>
                  {trip.days.map((day) => (
                    <Option key={day.id} value={day.id}>
                      第 {day.dayNumber} 天 · {day.date || day.title}
                    </Option>
                  ))}
                </TripSelect>
              </div>
            </div>
            <div className="min-w-0 space-y-1">
              <span>抢票提醒（北京时间）</span>
              <TripDateTimeField
                label="抢票提醒（北京时间）"
                value={draft.remindAt}
                onChange={(remindAt) => update({ remindAt })}
                className="w-full"
              />
            </div>
            {field('url', '预订链接', 'url')}
            {!validLink && (
              <p role="alert" className="text-danger">
                请输入完整的网页链接（以 http:// 或 https:// 开头）
              </p>
            )}
            <label htmlFor="booking-note" className="space-y-1">
              <span>备注</span>
              <TextArea id="booking-note"
                className={input}
                maxLength={5000}
                value={draft.note ?? ''}
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label
              aria-disabled={uploading || undefined}
              className={`button button--secondary button--sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
                uploading ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <ImagePlus size={15} />
              {uploading ? '正在上传…' : '上传凭证'}
              <input
                type="file"
                multiple
                accept="image/*"
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  void upload(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
            </label>
            <span>也可以直接粘贴截图</span>
          </div>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <Vouchers
            images={draft.images}
            remove={(url) => update({ images: draft.images?.filter((image) => image !== url) })}
          />
          {canAutoRecord && (
            <Checkbox className="flex items-center gap-2 rounded-xl bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-secondary cursor-pointer"
              isSelected={syncExpense}
              onChange={selected => setSyncExpense(selected)}
            >
              <Checkbox.Content>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                <span>
                保存后同步计入「费用」实际账单（¥{formatMoney(draft.cost || 0)}
                {trip.travelers?.length ? '，默认全员AA均摊，可随时改付款人' : ''}）
              </span>
              </Checkbox.Content>
            </Checkbox>
          )}
        </Modal.Body>
        <Modal.Footer className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" type="button" onPress={close}>
            取消
          </Button>
          <Button
            variant="primary" size="sm"
            type="submit"
            isDisabled={uploading || !draft.title.trim() || !validLink}
          >
            保存预订
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

function Confirmation({ number }: { number: string }) {
  const [feedback, setFeedback] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="select-all">确认号 {number}</span>
      <Button variant="ghost" size="sm"
        type="button"
        className={action}
        onPress={async () => {
          const ok = await copyTextToClipboard(number);
          setFeedback(ok ? '已复制' : '请手动复制');
        }}
      >
        <Copy className="size-[13px] shrink-0" />
        <span aria-live="polite">{feedback || '复制'}</span>
      </Button>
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
  initialSubView = 'bookings',
  onChangeSubView,
  onSaveBookings,
  onUpdateDayMeta,
  onToggleHotelCircle,
  onEditPlace,
  onOpenFlightManager,
  onOpenAddExpense,
  onQuickRecordBookings,
  onSelectPlaceOnMap,
}: BookingsViewProps) => {
  const [subView, setSubView] = useState<'bookings' | 'hotels'>(initialSubView);
  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);
  const [status, setStatus] = useState<BookingStatus | 'all'>('all');
  const [category, setCategory] = useState<BookingCategory | 'all'>('all');
  const [editing, setEditing] = useState<TripBookingItem | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const [syncingBookings, setSyncingBookings] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const bookings = trip.bookings ?? [];
  const hotelsCount = trip.places.filter((p) => p.category === 'hotel').length;
  const switchSubView = (next: 'bookings' | 'hotels') => {
    setSubView(next);
    onChangeSubView?.(next);
  };
  const recorded = recordedBookingIds(trip);
  const reminders = getReminders(trip);
  const unrecordedBooked = findUnrecordedBookedItems(trip, recorded);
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
    <div className="h-full min-h-0 overflow-y-auto text-sm text-foreground">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="flex items-center gap-2 text-xl font-bold">
              <CalendarCheck className="text-accent" />
              行程预订
            </h1>
            <Segments
              label="预订页子视图"
              value={subView}
              onChange={switchSubView}
            >
              <ToggleButton id="bookings" className="h-8 px-3 text-xs">
                <CalendarCheck className="size-3.5" />
                <span>预订清单 ({bookings.length})</span>
              </ToggleButton>
              <ToggleButton id="hotels" className="h-8 px-3 text-xs">
                <BedDouble className="size-3.5" />
                <span>住宿选址 ({hotelsCount})</span>
              </ToggleButton>
            </Segments>
          </div>
          {subView === 'bookings' && (
            <Button
              variant="primary" size="sm"
              type="button"
              onPress={() =>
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
          )}
        </div>
        {subView === 'hotels' ? (
          <HotelComparisonView
            trip={trip}
            onUpdateDayMeta={onUpdateDayMeta}
            onToggleHotelCircle={onToggleHotelCircle}
            onEditPlace={onEditPlace}
            onSelectPlaceOnMap={onSelectPlaceOnMap}
            onCreateBookingForHotel={(hotel, assignedDays) => {
              const firstDay = assignedDays[0];
              const lastDay = assignedDays.at(-1);
              setEditing({
                id: '',
                title: hotel.name,
                category: 'hotel',
                status: 'pending',
                placeId: hotel.id,
                dayId: firstDay?.id,
                date: firstDay?.date,
                endDate: lastDay?.date ? nextDate(lastDay.date) : undefined,
                cost: hotel.cost > 0 ? roundMoney(hotel.cost * Math.max(1, assignedDays.length)) : undefined,
                note: hotel.bookingNote || undefined,
                createdAt: Date.now(),
              });
            }}
          />
        ) : (
        <>
        <Surface className="shadow-surface flex flex-wrap items-center gap-3 rounded-3xl p-4">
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
              <Button variant="primary" size="sm"
                type="button"
                isDisabled={syncingBookings}
                onPress={() => void syncToLedger(unrecordedBooked)}
                className="text-xs gap-1.5"
              >
                <Wallet className="size-[13px] shrink-0" />
                {syncingBookings
                  ? '正在同步入账…'
                  : `同步 ${unrecordedBooked.length} 笔已订费用入账 (¥${formatMoney(unrecordedTotal)})`}
              </Button>
            )}
            <div className="text-xs text-muted">
              预订总额（不含已取消）{' '}
              <strong className="text-lg text-foreground">¥{formatMoney(total)}</strong>
            </div>
          </div>
          {syncMessage && (
            <p role="status" className="w-full text-xs text-accent-soft-foreground font-medium">
              {syncMessage}
            </p>
          )}
        </Surface>
        {reminders.length > 0 && (
          <Surface className="shadow-surface space-y-3 rounded-3xl p-4">
            <h2 className="font-semibold text-foreground">行程待跟进预订 · {reminders.length}</h2>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {reminders.map((item) => {
                const place = item.placeId && places.get(item.placeId);
                return (
                  <div
                    key={item.id}
                    className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface-secondary p-3 wrap-anywhere"
                  >
                    <strong>
                      {categories[item.category]} · {item.title}
                    </strong>
                    <p className="text-xs text-muted">
                      {schedule(item)} {item.cost != null && ` · ¥${formatMoney(item.cost)}`}
                    </p>
                    {item.note && (
                      <p className="line-clamp-2 text-xs text-muted">{item.note}</p>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-3">
                      <Button variant="primary" size="sm"
                        className="text-xs"
                        type="button"
                        onPress={() =>
                          save({
                            ...item,
                            remindAt: inferBookingRemindAt(item.date, item.note),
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
                          <Button variant="ghost" size="sm"
                            className={action}
                            type="button"
                            onPress={() => onEditPlace(place)}
                          >
                            编辑地点
                          </Button>
                          {onSelectPlaceOnMap && (
                            <Button variant="ghost" size="sm"
                              className={action}
                              type="button"
                              onPress={() => onSelectPlaceOnMap(place.id)}
                            >
                              在地图查看
                            </Button>
                          )}
                        </>
                      ) : (
                        <Button variant="ghost" size="sm" className={action} type="button" onPress={onOpenFlightManager}>
                          管理往返大交通
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Surface>
        )}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-base font-semibold">正式预订清单 · {visible.length}</h2>
            <TripSelect
              aria-label="筛选预订状态"
              className="px-3 text-xs"
              value={status}
              onValueChange={(nextValue) => setStatus(nextValue as typeof status)}
            >
              <Option value="all">全部状态</Option>
              {statusKeys.map((key) => (
                <Option key={key} value={key}>
                  {statuses[key].label}
                </Option>
              ))}
            </TripSelect>
            <TripSelect
              aria-label="筛选预订类别"
              className="px-3 text-xs"
              value={category}
              onValueChange={(nextValue) => setCategory(nextValue as typeof category)}
            >
              <Option value="all">全部类别</Option>
              {Object.entries(categories).map(([key, label]) => (
                <Option key={key} value={key}>
                  {label}
                </Option>
              ))}
            </TripSelect>
          </div>
          {!visible.length && (
            <p className="rounded-2xl border border-dashed border-border p-8 text-center text-muted">
              {bookings.length
                ? '没有符合筛选条件的预订'
                : '暂无预订，可新建预订或从行程中转入。'}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {visible.map((item) => {
              const current = statuses[item.status];
              const countdown = item.status === 'pending' && formatRemindCountdown(item.remindAt, now);
              const link = webUrl(item.url);
              const place = item.placeId && places.get(item.placeId);
              const day = trip.days.find((d) => d.id === item.dayId);
              return (
                <Surface
                  key={item.id}
                  className="shadow-surface flex min-w-0 flex-col gap-3 rounded-3xl p-5 wrap-anywhere"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip size="sm" className="h-auto leading-normal rounded-full bg-accent/10 px-2 py-1 text-xs text-accent-soft-foreground">{categories[item.category]}</Chip>
                    <h3 className="font-semibold">{item.title}</h3>
                    <Button variant="ghost" size="sm"
                      type="button"
                      aria-label={`切换为${statuses[current.next].label}`}
                      className={
                        `ml-auto rounded-full px-3 py-1 text-xs font-semibold ${current.style}`
                      }
                      onPress={() => save({ ...item, status: current.next })}
                    >
                      {current.label}
                    </Button>
                  </div>
                  {countdown && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-soft-foreground"
                        title={`北京时间 ${item.remindAt?.replace('T', ' ')}`}>
                        {countdown}
                      </span>
                      <Button type="button" size="sm" variant="ghost" className={action}
                        onPress={() => downloadBookingIcs(item, trip.name)}>
                        <CalendarCheck className="size-3.5 shrink-0" /> 加入日历
                      </Button>
                    </div>
                  )}
                  <div className="space-y-1 text-xs text-muted">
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
                    <p className="whitespace-pre-wrap text-xs text-muted">{item.note}</p>
                  )}
                  <Vouchers images={item.images} />
                  <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-separator pt-3">
                    <strong className="mr-auto">
                      {item.cost == null ? '费用待定' : `¥${formatMoney(item.cost)}`}
                    </strong>
                    <Button variant="ghost" size="sm" className={action} type="button" onPress={() => setEditing(item)}>
                      编辑
                    </Button>
                    <ConfirmAction
                      title="删除预订"
                      description={`确定删除预订「${item.title}」？`}
                      action="删除"
                      onConfirm={() => onSaveBookings(bookings.filter((b) => b.id !== item.id))}
                    >
                      <Button variant="danger-soft" size="sm" type="button" className="py-1 text-xs">删除</Button>
                    </ConfirmAction>
                    {recorded.has(item.id) ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-1.5 text-xs font-semibold text-success-soft-foreground">
                        <Check size={13} /> 已计入账单
                      </span>
                    ) : (
                      <Button
                        type="button"
                        variant={item.status === 'booked' && (item.cost || 0) > 0 ? 'primary' : 'secondary'} size="sm"
                        onPress={() =>
                          onOpenAddExpense(buildExpensePrefillFromBooking(item, trip))
                        }
                      >
                        记入账单
                      </Button>
                    )}
                  </div>
                </Surface>
              );
            })}
          </div>
        </section>
        </>
        )}
        {editing && (
          <BookingEditor
            trip={trip}
            initial={editing}
            alreadyRecorded={recorded.has(editing.id)}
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
