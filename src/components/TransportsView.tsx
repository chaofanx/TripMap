'use client';

import { Button, Chip, Input, Surface } from '@heroui/react';
import { Modal } from './ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { TripDateField, TripTimeField } from '@/components/ui/ScheduleFields';
import { ArrowRight, Plus, RefreshCw, Route } from 'lucide-react';
import { useState } from 'react';
import { TransportIcon } from '@/components/icons/TripIcons';
import { TRANSPORT_META } from '@/constants/ui';
import {
  getTransportTypeLabel,
  type ExtraTransportKind,
  type FlightInfo,
  type RouteSegment,
  type TripDay,
  type TripPlan,
  type TripTransportLeg,
} from '@/types/trip';
import { type ExpensePrefill, formatMoney, roundMoney } from '@/utils/expense';
import { formatDistance, formatDuration } from '@/utils/geo';

export interface TransportsViewProps {
  trip: TripPlan;
  hasAmapKey: boolean;
  refreshingRoutes: boolean;
  onOpenFlightManager: () => void;
  onSaveExtraTransports: (legs: TripTransportLeg[]) => void;
  onUpdateSegmentPatch: (dayId: string, segKey: string, patch: Partial<RouteSegment>) => void;
  onRefreshAllRealRoutes: () => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onJumpToDay?: (dayId: string) => void;
}

const kinds: Record<ExtraTransportKind, string> = {
  train: '高铁动车',
  flight: '航班',
  car: '租车自驾',
  bus: '大巴',
  ferry: '渡轮',
  other: '其他',
};
const input = 'w-full min-w-0 text-sm';
const action = 'text-xs font-semibold text-accent hover:underline py-1';

function arrivalOffset(days?: number) {
  return days ? <sup className="ml-1 text-xs text-accent">+{days}天</sup> : null;
}

function BoardingPass({
  flight,
  direction,
  count,
  day,
  open,
  expense,
}: {
  flight?: FlightInfo | null;
  direction: string;
  count: number;
  day?: TripDay;
  open: () => void;
  expense: TransportsViewProps['onOpenAddExpense'];
}) {
  if (!flight)
    return (
      <Button variant="ghost" size="sm"
        type="button"
        onPress={open}
        className="flex w-full min-w-0 h-auto min-h-16 md:min-h-36 items-center justify-center gap-2 rounded-3xl border border-dashed border-border text-accent hover:bg-surface-hover"
      >
        <Plus className="size-[18px] shrink-0" /> 添加{direction}航班或火车
      </Button>
    );
  const label = flight.flightNo || getTransportTypeLabel(flight);
  const amount = flight.cost == null ? undefined : roundMoney(flight.cost * count);
  const date = flight.date || day?.date;
  return (
    <Surface className="shadow-surface flex min-w-0 flex-col overflow-hidden rounded-3xl wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2 bg-surface-secondary px-5 py-3 text-foreground [&>svg]:text-accent">
        <TransportIcon mode={flight.kind ?? 'flight'} className="size-5" />
        <strong>
          {direction} · {label}
        </strong>
        <span className="text-xs">{flight.airline || getTransportTypeLabel(flight)}</span>
        <span className="ml-auto text-xs">{date || '日期待定'}</span>
      </div>
      <div className="grid flex-1 grid-cols-[1fr_auto_1fr] gap-2 p-5">
        <div>
          <strong className="text-2xl tabular-nums">{flight.depTime || '--:--'}</strong>
          <p>{flight.depAirport || flight.depCity || '出发地待定'}</p>
          <p className="text-xs text-muted">
            {flight.depIata} {flight.depTerminal}
          </p>
        </div>
        <div className="pt-1 text-center text-xs text-muted">
          {flight.durationMinutes ? formatDuration(flight.durationMinutes) : '时长待定'}
          <ArrowRight className="mx-auto mt-1 text-accent" size={18} />
        </div>
        <div className="text-right">
          <strong className="text-2xl tabular-nums">{flight.arrTime || '--:--'}</strong>
          {arrivalOffset(flight.arriveDayDiff)}
          <p>{flight.arrAirport || flight.arrCity || '到达地待定'}</p>
          <p className="text-xs text-muted">
            {flight.arrIata} {flight.arrTerminal}
          </p>
        </div>
      </div>
      {flight.isReferenceSchedule && (
        <p className="px-5 pb-2 text-xs text-warning-soft-foreground">参考时刻，以实际出票为准</p>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-dashed border-separator px-5 py-3 text-xs">
        <span>{flight.seatInfo || '座位待定'}</span>
        <strong className="ml-auto">
          {amount == null ? '费用待定' : `¥${formatMoney(amount)} / ${count}人`}
        </strong>
        <Button
          variant="secondary" size="sm"
          type="button"
          onPress={() =>
            expense({
              category: 'transport',
              amount,
              date,
              time: flight.depTime,
              dayId: day?.id,
              note: `${direction} ${label}`,
            })
          }
        >
          记入账单
        </Button>
      </div>
    </Surface>
  );
}

function LegEditor({
  leg,
  trip,
  close,
  save,
}: {
  leg: TripTransportLeg;
  trip: TripPlan;
  close: () => void;
  save: (next: TripTransportLeg) => void;
}) {
  const [date, setDate] = useState(leg.date ?? '');
  const [depTime, setDepTime] = useState(leg.depTime ?? '');
  const [arrTime, setArrTime] = useState(leg.arrTime ?? '');
  const field = (
    name: keyof TripTransportLeg,
    label: string,
    type = 'text',
    maxLength = 200
  ) => (
    <label className="min-w-0 space-y-1">
      <span>{label}</span>
      <Input
        className={input}
        name={name}
        defaultValue={leg[name]}
        type={type}
        required={name === 'title'}
        pattern={name === 'title' ? '.*\\S.*' : undefined}
        maxLength={maxLength}
        min={type === 'number' ? 0 : undefined}
        max={
          type !== 'number'
            ? undefined
            : name === 'cost'
              ? 10000000
              : name === 'arriveDayDiff'
                ? 30
                : 100000
        }
        step={name === 'cost' ? 0.01 : undefined}
      />
    </label>
  );
  return (
    <Modal title={leg.id ? '编辑交通段' : '添加城际/补充交通'} onDismiss={close} className="w-full max-w-[38rem]">
      <form
        className="flex flex-col flex-1 min-h-0"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const value = (key: keyof TripTransportLeg) => String(data.get(key) ?? '').trim();
          const number = (key: keyof TripTransportLeg) =>
            value(key) ? Number(value(key)) : undefined;
          save({
            ...leg,
            kind: value('kind') as ExtraTransportKind,
            title: value('title'),
            carrier: value('carrier'),
            code: value('code'),
            date,
            depLocation: value('depLocation'),
            arrLocation: value('arrLocation'),
            depTime,
            arrTime,
            arriveDayDiff: number('arriveDayDiff'),
            durationMinutes: number('durationMinutes'),
            cost: number('cost'),
            bookingRef: value('bookingRef'),
            seatInfo: value('seatInfo'),
            dayId: value('dayId') || undefined,
            note: value('note'),
          });
        }}
      >
        <Modal.Header
          icon={
            <span className="size-8 rounded-xl bg-accent-soft text-accent flex items-center justify-center">
              <Route className="size-4" />
            </span>
          }
          title={leg.id ? '编辑交通段' : '添加城际/补充交通'}
          onClose={close}
          closeLabel="关闭交通段编辑"
        />
        <Modal.Body className="space-y-4 p-5 text-xs text-ink-secondary">
          <div className="grid grid-cols-2 gap-3">
            {field('title', '标题（必填）', 'text', 300)}
            <label className="space-y-1">
              <span>交通方式</span>
              <TripSelect aria-label="交通方式" name="kind" className={input} defaultValue={leg.kind}>
                {Object.entries(kinds).map(([id, label]) => (
                  <Option key={id} value={id}>
                    {label}
                  </Option>
                ))}
              </TripSelect>
            </label>
            {field('code', '车次 / 航班号', 'text', 100)}
            {field('carrier', '承运方')}
            <div className="min-w-0 space-y-1">
              <span>出发日期</span>
              <TripDateField
                label="出发日期"
                value={date}
                onChange={setDate}
                className="w-full"
              />
            </div>
            <label className="min-w-0 space-y-1">
              <span>关联行程</span>
              <TripSelect aria-label="关联行程" name="dayId" className={input} defaultValue={leg.dayId}>
                <Option value="">不关联</Option>
                {trip.days.map((day) => (
                  <Option key={day.id} value={day.id}>
                    第 {day.dayNumber} 天 · {day.date || day.title}
                  </Option>
                ))}
              </TripSelect>
            </label>
            {field('depLocation', '出发地', 'text', 300)}
            {field('arrLocation', '目的地', 'text', 300)}
            <div className="min-w-0 space-y-1">
              <span>出发时间</span>
              <TripTimeField
                label="出发时间"
                value={depTime}
                onChange={setDepTime}
                className="w-full text-xs"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <span>到达时间</span>
              <TripTimeField
                label="到达时间"
                value={arrTime}
                onChange={setArrTime}
                className="w-full text-xs"
              />
            </div>
            {field('arriveDayDiff', '跨天数', 'number')}
            {field('durationMinutes', '时长（分钟）', 'number')}
            {field('bookingRef', '预订编号')}
            {field('seatInfo', '座位信息')}
            {field('cost', '总费用（元）', 'number')}
            {field('note', '备注', 'text', 2000)}
          </div>
        </Modal.Body>
        <Modal.Footer className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onPress={close}>
            取消
          </Button>
          <Button type="submit" variant="primary" size="sm">
            保存交通段
          </Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}

export const TransportsView = ({
  trip,
  hasAmapKey,
  refreshingRoutes,
  onOpenFlightManager,
  onSaveExtraTransports,
  onUpdateSegmentPatch,
  onRefreshAllRealRoutes,
  onOpenAddExpense,
  onJumpToDay,
}: TransportsViewProps) => {
  const [editing, setEditing] = useState<TripTransportLeg | null>(null);
  const legs = trip.extraTransports ?? [];
  const count = Math.max(1, trip.travelersCount || 1);
  const places = new Map(trip.places.map((p) => [p.id, p.name]));
  const days = trip.days.map((day) => {
    const pairs = day.stops.slice(1).map((to, i) => {
      const from = day.stops[i];
      const key = `${from.id}__${to.id}`;
      return {
        key,
        from: places.get(from.placeId),
        to: places.get(to.placeId),
        segment: day.segments[key],
      };
    });
    return {
      day,
      pairs,
      distance: pairs.reduce((sum, p) => sum + (p.segment?.distanceMeters || 0), 0),
      minutes: pairs.reduce((sum, p) => sum + (p.segment?.durationMinutes || 0), 0),
      cost: pairs.reduce(
        (sum, { segment }) =>
          sum + (segment?.cost || 0) * (segment?.mode === 'taxi' ? 1 : count),
        0
      ),
    };
  });
  const flights = [trip.outboundFlight, trip.returnFlight].filter(Boolean);
  const total =
    flights.reduce((sum, f) => sum + (f?.cost || 0) * count, 0) +
    legs.reduce((sum, leg) => sum + (leg.cost || 0), 0) +
    days.reduce((sum, d) => sum + d.cost, 0);
  const metrics = [
    ['往返及补充交通', `${flights.length + legs.length} 段`],
    ['站间总距离', formatDistance(days.reduce((sum, d) => sum + d.distance, 0))],
    ['站间总时长', formatDuration(days.reduce((sum, d) => sum + d.minutes, 0))],
    ['预计交通费', `¥${formatMoney(total)}`],
  ];
  const add = () =>
    setEditing({
      id: '',
      kind: 'train',
      title: '',
      date: trip.startDate,
      depLocation: '',
      arrLocation: '',
      createdAt: Date.now(),
    });
  return (
    <div className="h-full min-h-0 overflow-y-auto text-sm text-foreground">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto flex items-center gap-2 text-xl font-bold">
            <Route className="text-accent" />
            交通安排
          </h1>
          <Button variant="secondary" size="sm" type="button" onPress={onOpenFlightManager}>
            管理往返大交通
          </Button>
          <Button
            variant="secondary" size="sm"
            type="button"
            isDisabled={!hasAmapKey || refreshingRoutes}
            aria-label={hasAmapKey ? undefined : '实时路线暂不可用'}
            onPress={onRefreshAllRealRoutes}
          >
            <RefreshCw
              className={refreshingRoutes ? 'size-[13px] shrink-0 animate-spin' : 'size-[13px] shrink-0'}
            />
            {refreshingRoutes ? '刷新中…' : '刷新高德真实路线'}
          </Button>
          <Button type="button" variant="primary" size="sm" onPress={add}>
            + 添加城际/补充交通
          </Button>
        </div>
        <Surface className="shadow-surface grid grid-cols-2 gap-4 rounded-3xl p-5 sm:grid-cols-4">
          {metrics.map(([label, value]) => (
            <div key={label}>
              <p className="text-xs text-muted">{label}</p>
              <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">{value}</p>
            </div>
          ))}
        </Surface>
        <section className="space-y-3">
          <h2 className="text-base font-semibold">往返大交通</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <BoardingPass
              direction="去程"
              flight={trip.outboundFlight}
              day={trip.days[0]}
              count={count}
              open={onOpenFlightManager}
              expense={onOpenAddExpense}
            />
            <BoardingPass
              direction="返程"
              flight={trip.returnFlight}
              day={trip.days.at(-1)}
              count={count}
              open={onOpenFlightManager}
              expense={onOpenAddExpense}
            />
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="text-base font-semibold">城际 / 补充交通段</h2>
          {!legs.length && (
            <Button variant="ghost" size="sm"
              className="w-full rounded-2xl border border-dashed border-border p-5 text-accent hover:bg-surface-hover min-w-0"
              type="button"
              onPress={add}
            >
              + 添加城际车次、租车或渡轮
            </Button>
          )}
          {[...legs]
            .sort(
              (a, b) =>
                (a.date || '9999-12-31').localeCompare(b.date || '9999-12-31') ||
                (a.depTime || '').localeCompare(b.depTime || '')
            )
            .map((leg) => (
              <Surface
                key={leg.id}
                className="shadow-surface flex flex-wrap items-center gap-3 rounded-2xl p-4 wrap-anywhere"
              >
                <div className="min-w-0 flex-auto space-y-1">
                  <p>
                    <Chip size="sm" className="h-auto leading-normal mr-2 rounded-full bg-accent/10 px-2 py-1 text-xs text-accent-soft-foreground">{kinds[leg.kind]}</Chip>
                    <strong>{leg.title}</strong> {leg.code} {leg.carrier}
                  </p>
                  <p>
                    {leg.date || '日期待定'} · {leg.depLocation} {leg.depTime} →{' '}
                    {leg.arrLocation} {leg.arrTime}
                    {arrivalOffset(leg.arriveDayDiff)}
                    {leg.durationMinutes ? ` · ${formatDuration(leg.durationMinutes)}` : ''}
                  </p>
                  <p className="text-xs text-muted">
                    {[leg.seatInfo, leg.bookingRef && `预订号 ${leg.bookingRef}`, leg.note]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <strong>{leg.cost == null ? '费用待定' : `¥${formatMoney(leg.cost)}`}</strong>
                <Button variant="ghost" size="sm" type="button" className={action} onPress={() => setEditing(leg)}>
                  编辑
                </Button>
                <ConfirmAction
                  title="删除交通段"
                  description={`确定删除交通段「${leg.title}」？`}
                  action="删除"
                  onConfirm={() => onSaveExtraTransports(legs.filter((l) => l.id !== leg.id))}
                >
                  <Button variant="danger-soft" size="sm" type="button" className="py-1 text-xs">删除</Button>
                </ConfirmAction>
                <Button
                  type="button"
                  variant="secondary" size="sm"
                  onPress={() =>
                    onOpenAddExpense({
                      category: 'transport',
                      amount: leg.cost,
                      date: leg.date,
                      time: leg.depTime,
                      dayId: leg.dayId,
                      note: [leg.title, leg.code].filter(Boolean).join(' '),
                    })
                  }
                >
                  记入账单
                </Button>
              </Surface>
            ))}
        </section>
        <section className="space-y-3">
          <h2 className="text-base font-semibold">每日市内交通汇总</h2>
          {!days.length && <p className="text-muted">请先添加行程日。</p>}
          {days.map(({ day, pairs, distance, minutes, cost }) => (
            <Surface key={day.id} className="shadow-surface divide-y divide-separator rounded-2xl px-4">
              <div className="flex flex-wrap items-center gap-3 py-3">
                <strong style={{ borderColor: day.color }} className="border-l-4 pl-2">
                  第 {day.dayNumber} 天 {day.title}
                </strong>
                <span className="text-xs text-muted">
                  {day.date} · {formatDistance(distance)} · {formatDuration(minutes)} · ¥
                  {formatMoney(cost)}
                </span>
                {onJumpToDay && (
                  <Button variant="ghost" size="sm"
                    type="button"
                    className={`${action} ml-auto`}
                    onPress={() => onJumpToDay(day.id)}
                  >
                    查看当日排程
                  </Button>
                )}
              </div>
              {!pairs.length && (
                <p className="py-3 text-xs text-muted">
                  当天安排两个以上地点即可查看路线。
                </p>
              )}
              {pairs.map(({ key, from, to, segment }) => (
                <div key={key} className="grid items-center gap-3 py-3 sm:grid-cols-[1fr_44%]">
                  <div className="flex min-w-0 items-center gap-3">
                    {segment && (
                      <span
                        title={TRANSPORT_META[segment.mode].label}
                        style={{ color: TRANSPORT_META[segment.mode].color }}
                      >
                        <TransportIcon mode={segment.mode} className="size-5" />
                      </span>
                    )}
                    <div className="wrap-anywhere">
                      <p className="font-semibold">
                        {from || '未知地点'} → {to || '未知地点'}
                      </p>
                      <p className="text-xs text-muted">
                        {segment
                          ? [
                              TRANSPORT_META[segment.mode].short,
                              formatDistance(segment.distanceMeters),
                              formatDuration(segment.durationMinutes),
                              segment.autoSummary,
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : '路线待规划'}
                      </p>
                    </div>
                  </div>
                  {segment && (
                    <div className="flex items-end gap-2 text-xs text-muted">
                      <label className="w-24 shrink-0">
                        {segment.mode === 'taxi' ? '整车（元）' : '票价（元/人）'}
                        <Input
                          className={input}
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder="0"
                          value={segment.cost || ''}
                          onChange={(e) =>
                            onUpdateSegmentPatch(day.id, key, {
                              costUserSet: true,
                              cost: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                      </label>
                      <label className="min-w-0 flex-1">
                        交通备注
                        <Input
                          className={input}
                          maxLength={2000}
                          placeholder="车次、换乘等"
                          value={segment.transportNote}
                          onChange={(e) =>
                            onUpdateSegmentPatch(day.id, key, { transportNote: e.target.value })
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>
              ))}
            </Surface>
          ))}
        </section>
        {editing && (
          <LegEditor
            leg={editing}
            trip={trip}
            close={() => setEditing(null)}
            save={(next) => {
              onSaveExtraTransports(
                next.id
                  ? legs.map((l) => (l.id === next.id ? next : l))
                  : [...legs, { ...next, id: crypto.randomUUID() }]
              );
              setEditing(null);
            }}
          />
        )}
      </div>
    </div>
  );
};

export default TransportsView;
