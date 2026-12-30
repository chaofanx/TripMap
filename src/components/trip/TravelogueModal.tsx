'use client';

import { Button, Input } from '@heroui/react';
import { Link2, QrCode, RefreshCw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelTravelogueQrAction,
  getTravelogueStatusAction,
  linkTravelogueAction,
  pollTravelogueQrAction,
  startTravelogueQrAction,
  syncTravelogueAction,
  unlinkTravelogueAction,
} from '@/actions/travelogue';
import type { TravelogueStatus } from '@server/travelogueLink.ts';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { Modal } from '@/components/ui/Modal';

interface TravelogueModalProps {
  tripId: string;
  flushSave: () => Promise<boolean>;
  onClose: () => void;
}

export function TravelogueModal({ tripId, flushSave, onClose }: TravelogueModalProps) {
  const [status, setStatus] = useState<TravelogueStatus | null>(null);
  const [code, setCode] = useState('');
  const [codeMode, setCodeMode] = useState(false);
  const [pollPaused, setPollPaused] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [resultMessage, setResultMessage] = useState('');
  const pending = useRef(false);
  const manualSequence = useRef(0);

  const run = useCallback(async (fn: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    manualSequence.current += 1;
    setBusy(true);
    setError('');
    setResultMessage('');
    try {
      await fn();
    } catch {
      setError('操作未能确认完成，请刷新关联状态后重试');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(() => run(async () => {
    const result = await getTravelogueStatusAction(tripId);
    if (result.ok) {
      setStatus(result.status);
      setPollPaused(false);
    } else setError(result.message);
  }), [run, tripId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const requestId = status?.pending?.requestId;
  const expiresAt = status?.pending?.expiresAt;
  const expired = Boolean(expiresAt && now >= new Date(expiresAt).getTime());
  const endpointChanged = Boolean(status?.endpointChanged);

  useEffect(() => {
    if (!requestId) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [requestId]);

  useEffect(() => {
    if (!requestId || endpointChanged || pollPaused) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(async () => {
        if (stopped) return;
        if (pending.current) {
          next();
          return;
        }
        const sequence = manualSequence.current;
        try {
          const result = await pollTravelogueQrAction(tripId, requestId);
          if (stopped) return;
          // Do not overwrite a newer manual/cancel action with a stale poll.
          if (sequence !== manualSequence.current) {
            next();
            return;
          }
          if (result.status) setStatus(result.status);
          if (!result.ok) {
            setError(result.message);
            setPollPaused(true);
            return;
          }
          if (result.message) {
            setResultMessage(result.message);
            setError('');
          }
          if (result.status.pending?.requestId === requestId) next();
        } catch {
          if (!stopped && sequence === manualSequence.current) {
            setError('暂时无法确认扫码结果，请刷新状态重试');
            setPollPaused(true);
          } else if (!stopped) next();
        }
      }, 3000);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [requestId, endpointChanged, pollPaused, tripId]);

  function startQr() {
    void run(async () => {
      if (!await flushSave()) {
        setError('当前行程尚未保存，请处理保存提示后重试');
        return;
      }
      const result = await startTravelogueQrAction(tripId);
      if (result.status) setStatus(result.status);
      if (result.ok) {
        setPollPaused(false);
        setNow(Date.now());
        setCodeMode(false);
      } else setError(result.message);
    });
  }

  function cancelQr(forget = false) {
    if (!requestId) return;
    void run(async () => {
      const result = await cancelTravelogueQrAction(tripId, requestId, forget);
      if (result.status) setStatus(result.status);
      if (result.ok) {
        setResultMessage(result.message ?? '扫码状态已刷新。');
        setPollPaused(false);
      } else {
        setError(result.message);
        setPollPaused(true);
      }
    });
  }

  function saveFirstThenLink() {
    void run(async () => {
      if (!await flushSave()) {
        setError('当前行程尚未保存，请处理保存提示后重试');
        return;
      }
      const trimmed = code.trim();
      setCode('');
      const result = await linkTravelogueAction(tripId, trimmed);
      if (result.ok) {
        setStatus(result.status);
        setResultMessage('关联成功，可以手动同步行程了。');
      } else setError(result.message);
    });
  }

  function sync() {
    void run(async () => {
      if (!await flushSave()) {
        setError('当前行程尚未保存，请处理保存提示后重试');
        return;
      }
      const result = await syncTravelogueAction(tripId);
      if (!result.ok) {
        setError(result.message);
        if (result.status) setStatus(result.status);
        return;
      }
      setStatus(result.status);
      const { created, updated, unchanged, stale } = result.result;
      setResultMessage(`同步完成：新增 ${created} 项，更新 ${updated} 项，未变 ${unchanged} 项。${stale ? `另有 ${stale} 项已不在当前 TripMap 日程中，仍保留在小程序，请手动核对。` : ''}`);
    });
  }

  function unlink(forget: boolean) {
    void run(async () => {
      const result = await unlinkTravelogueAction(tripId, forget);
      if (result.ok) {
        setStatus(result.status);
        setResultMessage(forget ? '本地关联已解除。' : '关联已撤销，已同步日程仍保留在好用旅记。');
      } else setError(result.message);
    });
  }

  return (
    <Modal title="好用旅记联动" onDismiss={onClose} locked={busy} className="max-w-lg">
      <Modal.Header
        icon={<Link2 className="size-5 text-accent" />}
        title="好用旅记联动"
        subtitle="将已排定的旅行日程同步到微信小程序"
        onClose={onClose}
        closeDisabled={busy}
      />
      <Modal.Body className="px-5 py-4 space-y-4 text-sm">
        <p className="text-muted">
          绑定时发送行程名称和起止日期；手动同步时发送已排定且确认的地点、地址、坐标、时间与顺序。
          不发送备注、预订、图片或财务数据；TripMap 原账本不受影响。小程序的已有日程不会被自动删除。
        </p>
        {status?.link && (
          <div className="rounded-xl border border-separator p-3 space-y-1">
            <p className="font-semibold text-foreground">已关联：{status.link.bookTitle}</p>
            <p className="text-xs text-muted">
              {status.link.startDate} 至 {status.link.endDate}
            </p>
            <p className="text-xs text-muted">
              最近同步：{status.link.lastSyncedAt ? new Date(status.link.lastSyncedAt).toLocaleString('zh-CN') : '尚未同步'}
            </p>
          </div>
        )}
        {status?.endpointChanged ? (
          <p className="rounded-xl bg-warning-soft text-warning-soft-foreground p-3">
            好用旅记服务器配置已变更或移除。为保护授权凭证，不能向新服务器发送旧凭证。
            请先在原小程序的账本设置中撤销关联，再解除本地关联。
            未完成的扫码关联可在二维码过期后确认本地解除。
          </p>
        ) : status && !status.configured ? (
          <p className="rounded-xl bg-surface-secondary text-muted p-3">
            管理员尚未配置好用旅记接口。请联系管理员设置 USEFUL_TRAVELOGUE_API_URL。
          </p>
        ) : status?.pending ? (
          <div className="space-y-3">
            {!expired && status.pending.code ? (
              <>
                <p className="font-medium text-foreground">打开微信小程序，在目标账本设置中扫码并确认关联。</p>
                <div className="w-fit mx-auto rounded-2xl bg-white p-1">
                  <QRCodeSVG
                    value={`tripmap-link:v1:${status.pending.code}`}
                    size={192}
                    level="M"
                    marginSize={4}
                    title="好用旅记扫码关联二维码"
                  />
                </div>
                <p className="text-center text-xs text-muted" role="status">
                  {pollPaused ? '自动检查已暂停，请刷新状态重试' : '等待微信小程序确认'}
                  {' · '}
                  剩余 {Math.max(0, Math.ceil((new Date(status.pending.expiresAt).getTime() - now) / 1000))} 秒
                </p>
              </>
            ) : (
              <p className="rounded-xl bg-surface-secondary p-3 text-muted">
                二维码有效期已结束，正在核对是否已在小程序确认。请先处理当前扫码状态，再生成新二维码。
              </p>
            )}
            <p className="text-xs text-muted">关闭窗口不会自动取消扫码授权；重新打开将继续核对。请勿分享二维码给无关人员。</p>
          </div>
        ) : status && !status.link && (
          <div className="space-y-3">
            {codeMode ? (
              <>
                <ol className="list-decimal pl-5 space-y-1 text-foreground">
                  <li>在好用旅记选择或创建与本行程起止日期一致的账本。</li>
                  <li>由账本创建者在账本设置中生成 TripMap 一次性授权码（10 分钟有效）。</li>
                  <li>粘贴授权码建立关联，再确认同步行程。</li>
                </ol>
                <label htmlFor="travelogue-pair-code" className="block space-y-1">
                  <span className="font-medium">一次性授权码</span>
                  <Input
                    id="travelogue-pair-code"
                    type="password"
                    value={code}
                    onChange={event => setCode(event.target.value)}
                    disabled={busy}
                    maxLength={40}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="粘贴 22 位授权码"
                  />
                </label>
                <Button variant="ghost" size="sm" type="button" isDisabled={busy} onPress={() => { setCode(''); setCodeMode(false); }}>
                  返回扫码关联
                </Button>
              </>
            ) : (
              <>
                <ol className="list-decimal pl-5 space-y-1 text-foreground">
                  <li>在好用旅记选择或创建与本行程起止日期一致的账本。</li>
                  <li>点击生成二维码，二维码仅 5 分钟有效。</li>
                  <li>由账本创建者在小程序账本设置中扫码并确认名称和日期。</li>
                </ol>
                <div className="flex flex-col items-start gap-2">
                  <Button variant="primary" size="md" type="button" isDisabled={busy} onPress={startQr}>
                    <QrCode className="size-4" />生成关联二维码
                  </Button>
                  <Button variant="ghost" size="sm" type="button" isDisabled={busy} onPress={() => setCodeMode(true)}>
                    改用一次性授权码
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
        {busy && <p role="status" className="text-muted">正在处理，请稍候…</p>}
        {error && <p role="alert" className="rounded-xl bg-danger-soft p-3 text-danger-soft-foreground">{error}</p>}
        {resultMessage && <p role="status" className="rounded-xl bg-surface-secondary p-3 text-foreground">{resultMessage}</p>}
      </Modal.Body>
      <Modal.Footer className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" type="button" size="sm" isDisabled={busy} onPress={() => void refresh()}>
          <RefreshCw className="size-4" />刷新状态
        </Button>
        <div className="flex-1" />
        {status?.link && (
          status.endpointChanged ? (
            <ConfirmAction
              title="解除本地关联？"
              description="请确认已在原好用旅记账本撤销授权。此操作只清除 TripMap 本地凭证，不会联系原服务器或删除任何日程与账单。"
              action="确认已撤销并解除"
              onConfirm={() => unlink(true)}
            >
              <Button variant="danger" type="button" size="sm" isDisabled={busy}>解除本地关联</Button>
            </ConfirmAction>
          ) : (
            <>
              <ConfirmAction
                title="撤销好用旅记关联？"
                description="撤销后不能再同步，已有日程和账单仍保留在好用旅记。"
                action="撤销关联"
                onConfirm={() => unlink(false)}
              >
                <Button variant="secondary" type="button" size="sm" isDisabled={busy}>撤销关联</Button>
              </ConfirmAction>
              <ConfirmAction
                title="同步当前行程？"
                description="发送已确认排程的名称、日期、地点、地址、坐标、时间与顺序到关联账本；更新以前从本行程同步的对应记录。不会自动删除小程序日程，也不会同步任何费用或私密备注。"
                action="确认同步"
                onConfirm={sync}
              >
                <Button variant="primary" type="button" size="sm" isDisabled={busy}>同步行程</Button>
              </ConfirmAction>
            </>
          )
        )}
        {status?.pending && (
          <>
            {!status.endpointChanged && (
              <Button variant="secondary" size="sm" type="button" isDisabled={busy} onPress={() => cancelQr()}>
                取消扫码关联
              </Button>
            )}
            {expired && (status.endpointChanged || pollPaused) && (
              <ConfirmAction
                title="确认解除本地扫码关联？"
                description="仅在二维码已过期且确认小程序没有已关联账本，或已在原小程序撤销关联后使用。此操作只删除本地扫码凭证，不会撤销小程序中可能已确认的关联。"
                action="已核对，解除本地扫码"
                onConfirm={() => cancelQr(true)}
              >
                <Button variant="danger" type="button" size="sm" isDisabled={busy}>解除本地扫码</Button>
              </ConfirmAction>
            )}
          </>
        )}
        {status?.configured && !status.link && !status.pending && codeMode && (
          <Button
            variant="primary"
            type="button"
            size="sm"
            isDisabled={busy || !/^[A-Za-z0-9_-]{22}$/.test(code.trim())}
            onPress={saveFirstThenLink}
          >关联账本</Button>
        )}
      </Modal.Footer>
    </Modal>
  );
}
