'use client';

import { Button, Spinner } from '@heroui/react';
import { AlertCircle, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { inspectDay } from '@/services/assistantSearch';
import type { TripDay, TripPlan } from '@/types/trip';

interface DayInspectModalProps {
  trip: TripPlan;
  day: TripDay;
  onClose: () => void;
}

type InspectResult = Awaited<ReturnType<typeof inspectDay>>;

export default function DayInspectModal({ trip, day, onClose }: DayInspectModalProps) {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<InspectResult | null>(null);
  const [error, setError] = useState('');
  const controllerRef = useRef<AbortController | null>(null);

  const runInspect = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const data = await inspectDay(trip, day, controller.signal, { useJev: true });
      if (!controller.signal.aborted) {
        setResult(data);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : '快速巡检失败，请重试');
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [trip, day]);

  useEffect(() => {
    void runInspect();
    return () => controllerRef.current?.abort();
  }, [runInspect]);

  const sources = (result?.sources ?? []) as Array<
    InspectResult['sources'][number] & { place?: string }
  >;
  const checks = 'checks' in (result ?? {}) ? (result as { checks?: Array<{
    place: string;
    visit?: string;
    localRisks: string[];
    bookingRequired: boolean;
    booked: boolean;
  }> }).checks ?? [] : [];
  const noResults = 'noResults' in (result ?? {}) ? (result as { noResults?: string[] }).noResults ?? [] : [];
  const unchecked = 'unchecked' in (result ?? {}) ? (result as { unchecked?: string[] }).unchecked ?? [] : [];
  const filteredCount = 'filteredCount' in (result ?? {}) ? (result as { filteredCount?: number }).filteredCount ?? 0 : 0;

  return (
    <Modal
      title={`快速巡检 · Day ${day.dayNumber}`}
      onDismiss={onClose}
      className="sm:max-w-2xl! sm:max-h-[82dvh] text-xs"
    >
      <Modal.Header
        title={`快速巡检 · Day ${day.dayNumber}`}
        subtitle={day.date ? `${day.date} · 百度千帆检索 + Jev 风险分拣` : '请先设置当天日期'}
        icon={<ShieldAlert className="size-5 text-accent" />}
        onClose={onClose}
        actions={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            isDisabled={loading}
            onPress={() => void runInspect()}
          >
            <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            重试
          </Button>
        }
      />
      <Modal.Body className="p-4 sm:p-5 space-y-4">
        <p className="rounded-xl bg-surface-secondary p-3 text-muted leading-5">
          未查到公告或检索失败不代表确认开放；出发前请以景区官方公众号、售票处或电话核实为准。
        </p>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-muted">
            <Spinner aria-label="巡检中" className="size-4" />
            <span>正在逐站检索开放公告并用 Jev 筛选风险…</span>
          </div>
        )}

        {!loading && error && (
          <div role="alert" className="rounded-xl bg-danger-soft p-3 text-danger-soft-foreground">
            {error}
          </div>
        )}

        {!loading && !error && result && (
          <>
            {result.warning && (
              <div className="rounded-xl bg-warning-soft p-3 text-warning-soft-foreground flex items-start gap-2">
                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                <span>{result.warning}</span>
              </div>
            )}

            {checks.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-foreground">本地核查与预订状态</h3>
                <div className="space-y-2">
                  {checks.map((item) => (
                    <div key={`${item.place}-${item.visit ?? ''}`} className="rounded-xl border border-separator p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{item.place}</span>
                        <div className="flex items-center gap-1.5">
                          {item.visit && <span className="text-muted">{item.visit}</span>}
                          {item.booked ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                              <CheckCircle2 className="size-3" /> 已预订
                            </span>
                          ) : item.bookingRequired ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-medium text-danger-soft-foreground">
                              需预约未订
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {item.localRisks.map((msg) => (
                        <p key={msg} className="text-warning-soft-foreground">{msg}</p>
                      ))}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {(noResults.length > 0 || unchecked.length > 0) && (
              <div className="rounded-xl bg-warning-soft/70 p-3 space-y-1 text-warning-soft-foreground">
                {noResults.length > 0 && (
                  <p>未查到公开结果（不代表确认开放）：{noResults.join('、')}</p>
                )}
                {unchecked.length > 0 && (
                  <p>未完成检索：{unchecked.join('、')}</p>
                )}
              </div>
            )}

            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-foreground">公开公告线索（{sources.length} 条）</h3>
                {filteredCount > 0 && (
                  <span className="text-[11px] text-muted">
                    Jev 已过滤 {filteredCount} 条过期/无关结果
                  </span>
                )}
              </div>
              {sources.length === 0 ? (
                <p className="text-muted py-4 text-center">暂无可用的公开公告链接，请勿据此推定景区正常开放。</p>
              ) : (
                <div className="space-y-2">
                  {sources.map((source) => (
                    <a
                      key={`${source.url}-${source.place ?? ''}`}
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block rounded-xl border border-separator p-3 hover:border-accent space-y-1 transition-colors"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        {source.place && (
                          <span className="rounded-md bg-surface-secondary px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                            {source.place}
                          </span>
                        )}
                        {source.jev?.closureAlert && (
                          <span className="rounded-md bg-danger-soft px-1.5 py-0.5 text-[11px] font-medium text-danger-soft-foreground">
                            疑似闭馆/变更
                          </span>
                        )}
                        {source.jev?.bookingHint && (
                          <span className="rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning-soft-foreground">
                            需预约购票
                          </span>
                        )}
                      </div>
                      <p className="font-semibold text-foreground line-clamp-2">
                        {source.title} <ExternalLink className="inline size-3 text-muted" />
                      </p>
                      {source.snippet && (
                        <p className="text-muted line-clamp-2 leading-5">{source.snippet}</p>
                      )}
                      <p className="text-[11px] text-subtle">
                        {(() => {
                          try {
                            return new URL(source.url).hostname;
                          } catch {
                            return source.url;
                          }
                        })()} {source.publishedAt}
                      </p>
                    </a>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </Modal.Body>
      <Modal.Footer>
        <div className="flex justify-end">
          <Button type="button" variant="secondary" size="sm" onPress={onClose}>关闭</Button>
        </div>
      </Modal.Footer>
    </Modal>
  );
}
