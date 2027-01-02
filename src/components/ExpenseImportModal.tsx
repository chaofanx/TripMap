'use client';

import { Button, Checkbox, Input, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { Download, FileSpreadsheet, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { ChoiceGroup, Segments } from '@/components/ui/ChoiceGroup';
import { Modal } from '@/components/ui/Modal';
import { Option, TripSelect } from '@/components/ui/Select';
import { classifyBill, matchBillLinesWithJev, type BillJevMatches } from '@/services/billClassification';
import { unit } from '@/types/currency';
import { MAX_IMPORT_ROWS, type ImportExpense } from '@/types/expenseImport';
import type { ExpenseCategory, TripPlan, TripTraveler } from '@/types/trip';
import { billAmount, parseBill, type BillPreview } from '@/utils/billImport';
import { reviewBill } from '@/utils/billReview';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_META, formatMoney } from '@/utils/expense';
import { toCents } from '@/utils/expenseSplit';
import { converted } from '@/utils/ledger';

interface Props {
  trip: TripPlan;
  myTravelerId?: string;
  onRefreshRates: () => Promise<void>;
  onClose: () => void;
  onImport: (rows: ImportExpense[]) => Promise<boolean>;
}

type Allocation = Pick<ImportExpense, 'paidBy' | 'participants'>;
interface Draft {
  selected?: boolean;
  net?: string;
  changes?: Allocation & Partial<Pick<ImportExpense, 'category' | 'note' | 'bookingId'>>;
}

function AllocationFields({ travelers, value, onChange }: {
  travelers: TripTraveler[];
  value: Allocation;
  onChange: (change: Allocation) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 text-muted">付款人</span>
        <ChoiceGroup label="付款人" className="tm-choices" value={`:${value.paidBy ?? ''}`}
          onChange={key => onChange({ paidBy: key.slice(1) })}>
          {travelers.map(t => <ToggleButton id={`:${t.id}`} key={t.id}>{t.name}</ToggleButton>)}
        </ChoiceGroup>
        {!value.paidBy && <span className="text-warning-soft-foreground">请选择付款人</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 text-muted">AA 分摊</span>
        <ToggleButtonGroup aria-label="分摊人" isDetached className="tm-choices" selectionMode="multiple"
          disallowEmptySelection selectedKeys={value.participants ?? []}
          onSelectionChange={keys => onChange({ participants: Array.from(keys, String) })}>
          {travelers.map(t => <ToggleButton id={t.id} key={t.id}>{t.name}</ToggleButton>)}
        </ToggleButtonGroup>
      </div>
    </div>
  );
}

const sourceNames = { wechat: '微信支付', alipay: '支付宝', excel: 'Excel 模板' };

export default function ExpenseImportModal(props: Props) {
  const { config } = useTripWorkspace();
  const [bill, setBill] = useState<BillPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [classifying, setClassifying] = useState(false);
  const [classifyingText, setClassifyingText] = useState('');
  const [classification, setClassification] = useState('');
  const [jevMatches, setJevMatches] = useState<BillJevMatches>({
    duplicates: new Map(),
    bookings: new Map(),
  });
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const input = useRef<HTMLInputElement>(null);
  const read = async (file: File) => {
    controller.current?.abort();
    controller.current = new AbortController();
    const { signal } = controller.current;
    setClassifying(false);
    setClassifyingText('');
    setClassification('');
    setJevMatches({ duplicates: new Map(), bookings: new Map() });
    setBusy(true);
    setError('');
    setBill(undefined);
    let parsed: BillPreview;
    try {
      parsed = await parseBill(file, props.trip.id);
      setBill(parsed);
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取文件，请检查账单格式');
      return;
    } finally {
      setBusy(false);
    }
    if (!config.jevApiKeyConfigured || signal.aborted) return;
    setClassifying(true);
    setClassifyingText('Jev 正在识别行程内外的「其他」账目并核对重复/预订…');
    try {
      const [classifyResult, matchResult] = await Promise.allSettled([
        classifyBill(parsed, props.trip, signal),
        matchBillLinesWithJev(parsed, props.trip, signal),
      ]);
      if (signal.aborted) return;
      if (matchResult.status === 'fulfilled') {
        setJevMatches(matchResult.value);
      }
      if (classifyResult.status === 'fulfilled') {
        const changes = classifyResult.value;
        if (changes.size) {
          setBill(prev => prev ? { ...prev, lines: prev.lines.map(item => {
            const category = changes.get(item.line);
            return category ? { ...item, expense: { ...item.expense, category } } : item;
          }) } : prev);
          setClassification(`Jev 已为 ${changes.size} 笔账目补充分类，可逐笔编辑。`);
        }
      } else {
        const err = classifyResult.reason;
        setClassification(`${err instanceof Error ? err.message : 'Jev 分类失败'}，可手动修改分类。`);
      }
    } finally {
      if (!signal.aborted) setClassifying(false);
    }
  };

  const reclassify = async (noteOverrides: Record<number, string>): Promise<number[] | undefined> => {
    if (!bill || !config.jevApiKeyConfigured || classifying || busy) return;
    controller.current?.abort();
    controller.current = new AbortController();
    const { signal } = controller.current;
    setClassifying(true);
    setClassifyingText('Jev 正在重新分类全部待导入账目…');
    setClassification('');
    try {
      const changes = await classifyBill(bill, props.trip, signal, { mode: 'all', noteOverrides });
      if (signal.aborted) return;
      if (!changes.size) {
        setClassification('Jev 已核对全部账目，当前分类无需调整。');
        return [];
      }
      setBill(prev => prev ? { ...prev, lines: prev.lines.map(item => {
        const category = changes.get(item.line);
        return category ? { ...item, expense: { ...item.expense, category } } : item;
      }) } : prev);
      setClassification(`Jev 已重新分类 ${changes.size} 笔账目，可逐笔编辑。`);
      return [...changes.keys()];
    } catch (e) {
      if (!signal.aborted) setClassification(`${e instanceof Error ? e.message : 'Jev 分类失败'}，可手动修改分类。`);
      return undefined;
    } finally {
      if (!signal.aborted) setClassifying(false);
    }
  };

  return (
    <Modal title="导入账单" locked={busy} onDismiss={props.onClose} hideGrabber
      className={`text-xs text-ink-secondary tabular-nums ${bill ? 'sm:max-w-4xl! sm:w-[92vw]! sm:h-[82dvh] max-sm:h-dvh! max-sm:max-h-dvh! max-sm:rounded-none!' : 'sm:max-w-lg!'}`}>
      <Modal.Header title="导入账单" icon={<FileSpreadsheet className="size-5 text-accent" />}
        subtitle={bill ? `${sourceNames[bill.source]} · 勾选后才会导入行程账本` : '微信支付、支付宝或 TripMap Excel 模板'}
        onClose={props.onClose} closeDisabled={busy}
        actions={bill && <Button type="button" size="sm" variant="ghost" isDisabled={busy}
          onPress={() => input.current?.click()}>更换文件</Button>} />
      <input type="file" hidden aria-label="选择账单文件" accept=".xlsx,.csv" ref={input}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void read(file);
        }} />
      {bill ? (
        <Preview {...props} bill={bill} busy={busy || classifying} setBusy={setBusy}
          jevConfigured={Boolean(config.jevApiKeyConfigured)} jevMatches={jevMatches} onReclassify={reclassify}
          classification={classifying ? classifyingText : classification} />
      ) : (
        <Modal.Body className="p-5 space-y-4">
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-separator bg-surface-secondary p-6 text-center">
            <Button type="button" variant="primary" isDisabled={busy} onPress={() => input.current?.click()}>
              <Upload className="size-4" />{busy ? '正在本机解析…' : '选择文件'}
            </Button>
            <p className="leading-5">微信 .xlsx / .csv · 支付宝 .csv · 自定义 .xlsx<br />单个文件不超过 5 MB，压缩包请先解压</p>
          </div>
          <a className="inline-flex items-center gap-1.5 font-semibold text-accent" download href="/TripMap-账单导入模板.xlsx">
            <Download className="size-4" />下载 Excel 模板
          </a>
          <p className="flex gap-2 leading-5 text-muted"><ShieldCheck className="size-4 shrink-0 mt-0.5" />
            <span>原文件仅在本机读取。{config.jevApiKeyConfigured &&
              '选择微信或支付宝账单后，行程内外归为「其他」的商户和商品描述会自动发送给管理员配置的 Jev 服务，可能包含个人姓名。'}
              确认导入后，行程成员可看到勾选的费用和备注。</span>
          </p>
          {error && <p role="alert" className="text-danger">{error}</p>}
        </Modal.Body>
      )}
    </Modal>
  );
}

function Preview({ trip, myTravelerId, onRefreshRates, onImport, bill, busy, setBusy, classification, jevConfigured, jevMatches, onReclassify }: Props & {
  bill: BillPreview;
  classification: string;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  jevConfigured: boolean;
  jevMatches: BillJevMatches;
  onReclassify: (noteOverrides: Record<number, string>) => Promise<number[] | undefined>;
}) {
  const { lines, bookings, skipped, hasDates } = useMemo(() => reviewBill(bill, trip), [bill, trip]);
  const travelers = trip.travelers ?? [];
  const [defaults, setDefaults] = useState<Allocation>(() => travelers.length
    ? { paidBy: myTravelerId, participants: travelers.map(t => t.id) } : {});
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [editing, setEditing] = useState<number>();
  const [filter, setFilter] = useState<'inside' | 'outside' | 'selected'>('inside');
  const [limit, setLimit] = useState(50);
  const [failed, setFailed] = useState(false);
  const target = trip.exchange?.currency ?? 'CNY';
  const rates = trip.exchange?.rates;
  const rows = lines.map(item => {
    const draft = drafts[item.line] ?? {};
    const expense = { ...item.expense, ...defaults, ...draft.changes };
    if (item.partial) expense.amount = billAmount(draft.net ?? '');
    const rate = expense.currency === 'CNY' ? 1 : rates?.[expense.currency];
    const valid = !!rate && expense.amount > 0 && expense.amount <= item.expense.amount;
    const settled = valid ? converted(expense.amount, (rates?.[target] ?? 1) / rate) : 0;
    const jevDup = jevMatches.duplicates.get(item.line);
    const jevBooking = jevMatches.bookings.get(item.line);
    const review = [item.review, jevDup ? `Jev 疑似与已有账目「${jevDup.text}」重复` : ''].filter(Boolean).join(' · ');
    return { item, expense, draft, valid, settled, rate, review, jevBooking };
  });
  const selected = rows.filter(row => row.draft.selected);
  const outside = rows.filter(row => row.item.outside).length;
  const visible = rows.filter(row => filter === 'selected' ? row.draft.selected : row.item.outside === (filter === 'outside'));
  const hidden = selected.length - visible.filter(row => row.draft.selected).length;
  const eligible = visible.filter(row => row.valid && !row.review);
  const all = eligible.length > 0 && eligible.every(row => row.draft.selected);
  const total = selected.reduce((sum, row) => sum + toCents(row.settled), 0) / 100;
  const links = selected.flatMap(row => row.expense.bookingId ? [row.expense.bookingId] : []);
  const payload = selected.map(row => row.expense);
  let problem = '';
  if (selected.some(row => !row.valid)) problem = '请核对实付金额和汇率';
  else if (travelers.length && payload.some(e => !e.paidBy || !e.participants?.length)) problem = '请指定付款人和分摊人';
  else if (new Set(links).size < links.length) problem = '一笔预订只能关联一条账目';
  else if ((trip.expenses?.length ?? 0) + payload.length > 10000) problem = '导入后将超过行程 10,000 笔上限';
  else if (payload.length > MAX_IMPORT_ROWS || new Blob([JSON.stringify(payload)]).size > 900_000) {
    problem = '选择过多，请分批导入，每次最多 1,000 笔';
  }

  const bulk = () => {
    const next = { ...drafts };
    for (const { item, draft } of eligible) next[item.line] = { ...draft, selected: !all };
    setDrafts(next);
  };
  const triggerReclassify = async () => {
    if (busy) return;
    const noteOverrides = Object.fromEntries(
      Object.entries(drafts).flatMap(([line, draft]) =>
        draft.changes?.note !== undefined ? [[Number(line), draft.changes.note]] : []
      )
    );
    const changedLines = await onReclassify(noteOverrides);
    if (!changedLines?.length) return;
    setDrafts(prev => {
      const next = { ...prev };
      for (const line of changedLines) {
        const existing = next[line];
        if (!existing?.changes || !('category' in existing.changes)) continue;
        const { category: _removed, ...restChanges } = existing.changes;
        next[line] = { ...existing, changes: restChanges };
      }
      return next;
    });
  };
  const submit = async () => {
    if (busy || problem || !selected.length) return;
    setBusy(true);
    try {
      setFailed(!await onImport(payload));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal.Body className="px-4 sm:px-6 pb-3">
        {classification && <p role="status" className="mt-3 text-muted">{classification}</p>}
        <div className="rounded-2xl bg-surface-secondary p-3 mt-3">
          {travelers.length ? (
            <>
              <p className="mb-2 font-semibold">批量设置 <span className="font-normal text-muted">· 单独修改的项目优先</span></p>
              <AllocationFields travelers={travelers} value={defaults} onChange={change => setDefaults({ ...defaults, ...change })} />
            </>
          ) : '行程暂无同行人，导入后仅计入支出统计。'}
        </div>
        {skipped.length > 0 && (
          <details className="my-3 rounded-xl border border-separator p-3">
            <summary className="cursor-pointer font-semibold">已排除 {skipped.length} 笔 · 查看行号和原因</summary>
            <div className="mt-2 max-h-36 overflow-y-auto text-muted leading-5">
              {skipped.map(s => <p key={s.line}>第 {s.line} 行 · {s.reason}</p>)}
            </div>
          </details>
        )}
        {rows.some(row => !row.rate) && (
          <div className="flex gap-2 items-center mt-3 text-warning-soft-foreground">
            外币账目缺少汇率，暂时无法选择
            <Button type="button" size="sm" variant="secondary" isDisabled={busy}
              onPress={async () => {
                setBusy(true);
                try { await onRefreshRates(); } finally { setBusy(false); }
              }}>获取汇率</Button>
          </div>
        )}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-1 bg-surface py-3">
          <Segments label="账单范围" value={filter} onChange={next => { setFilter(next); setLimit(50); }}>
            <ToggleButton id="inside">{hasDates ? '行程内' : '全部'} {rows.length - outside}</ToggleButton>
            {hasDates && <ToggleButton id="outside">行程外 {outside}</ToggleButton>}
            <ToggleButton id="selected">已选 {selected.length}</ToggleButton>
          </Segments>
          <div className="flex flex-wrap items-center gap-1">
            {jevConfigured && lines.length > 0 && (
              <Button type="button" size="sm" variant="ghost" className="text-accent"
                isDisabled={busy} onPress={() => void triggerReclassify()}>
                <Sparkles className="size-3.5" />Jev 重新分类
              </Button>
            )}
            {filter !== 'selected' && <Button type="button" size="sm" variant="ghost" className="text-accent"
              isDisabled={!eligible.length} onPress={bulk}>{all ? '取消全选' : `全选可导入 ${eligible.length} 笔`}</Button>}
          </div>
        </div>
        {!visible.length && (
          <p className="py-10 text-center text-muted">
            {filter === 'selected' ? '还没有勾选账目' : outside && filter === 'inside' ? '行程内暂无支出，提前支付的费用可在「行程外」查看' : '没有可导入的账目'}
          </p>
        )}
        <div className="space-y-2 sm:space-y-0 sm:divide-y sm:divide-separator">
          {visible.slice(0, limit).map(({ item, expense, draft, valid, rate, review, jevBooking }) => {
            const open = editing === item.line;
            const update = (patch: Draft) => setDrafts(prev => ({ ...prev, [item.line]: { ...prev[item.line], ...patch } }));
            const change = (patch: Draft['changes']) => update({ changes: { ...draft.changes, ...patch } });
            const booking = bookings.find(b => b.id === expense.bookingId);
            return (
              <div key={item.line} className="py-3 max-sm:rounded-xl max-sm:border max-sm:border-separator max-sm:px-3">
                <div className="flex items-start gap-2">
                  <Checkbox className="shrink-0 mt-1" aria-label={`选择第 ${item.line} 行`}
                    isSelected={!!draft.selected} isDisabled={!valid} onChange={selected => update({ selected })}>
                    <Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control></Checkbox.Content>
                  </Checkbox>
                  <div className="min-w-0 flex-1">
                    <div className="grid items-center gap-1 sm:grid-cols-[8.5rem_1fr_3rem_7rem] sm:gap-3">
                      <span className="text-muted">{expense.date} {expense.time}</span>
                      <span className="font-semibold text-foreground wrap-anywhere whitespace-pre-wrap">{expense.note || '无备注'}</span>
                      <span className="text-muted">{EXPENSE_CATEGORY_META[expense.category].label}</span>
                      <strong className="sm:text-right">{unit(expense.currency)}{formatMoney(valid ? expense.amount : item.expense.amount)}</strong>
                    </div>
                    {review && <p className="mt-1 text-warning-soft-foreground wrap-anywhere">{review} · 请单独勾选</p>}
                    {item.partial && (
                      <div className="flex items-center flex-wrap gap-2 mt-2">
                        <span>原额 {formatMoney(item.expense.amount)}</span>
                        <Input className="w-28 text-xs" inputMode="decimal" aria-label="实付净额" placeholder="实付净额"
                          value={draft.net ?? ''} onChange={e => update({ net: e.target.value, selected: false })} />
                        {!valid && draft.net && <span className="text-danger">请输入大于零且不超过原额的金额</span>}
                      </div>
                    )}
                    {!rate && <p className="text-danger">缺少 {expense.currency} 汇率</p>}
                    {booking ? <p className="mt-1 text-accent">已关联 · {booking.title}</p>
                      : item.candidate ? <p className="mt-1 text-accent">可能对应预订「{item.candidate}」，可编辑关联</p>
                        : jevBooking && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-accent">
                            <span>Jev 推测对应预订「{jevBooking.title}」</span>
                            <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-accent"
                              onPress={() => change({ bookingId: jevBooking.id })}>
                              关联此预订
                            </Button>
                          </div>
                        )}
                    {travelers.length > 0 && (draft.changes?.paidBy || draft.changes?.participants) && (
                      <p className="text-muted mt-1">{travelers.find(t => t.id === expense.paidBy)?.name || '未指定'}付款 · {expense.participants?.length} 人分摊</p>
                    )}
                  </div>
                  <Button type="button" size="sm" variant="ghost" className="shrink-0 text-accent" aria-expanded={open}
                    onPress={() => setEditing(open ? undefined : item.line)}>{open ? '收起' : '编辑'}</Button>
                </div>
                {open && (
                  <div className="mt-3 space-y-3 rounded-xl bg-surface-secondary p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input aria-label="备注" placeholder="备注（同行人可见）" value={expense.note} maxLength={500}
                        onChange={e => change({ note: e.target.value })} className="min-w-36 flex-1 text-xs" />
                      <TripSelect aria-label="分类" className="w-28" value={expense.category}
                        onValueChange={value => change({ category: value as ExpenseCategory })}>
                        {EXPENSE_CATEGORIES.map(c => <Option key={c.id} value={c.id}>{c.label}</Option>)}
                      </TripSelect>
                    </div>
                    {bookings.length > 0 && (
                      <TripSelect aria-label="关联预订" value={expense.bookingId ?? ''}
                        onValueChange={value => change({ bookingId: value || undefined })}>
                        <Option value="">不关联预订</Option>
                        {bookings.map(b => <Option key={b.id} value={b.id}>{b.title} · {b.date} ¥{b.cost}</Option>)}
                      </TripSelect>
                    )}
                    {travelers.length > 0 && <AllocationFields travelers={travelers} value={expense} onChange={change} />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {visible.length > limit && <Button type="button" variant="ghost" size="sm" className="w-full" onPress={() => setLimit(limit + 50)}>显示更多</Button>}
      </Modal.Body>
      <Modal.Footer>
        <div className="flex items-center justify-between gap-2">
          <div>
            <strong className="text-sm text-foreground">已选 {selected.length} 笔 · {unit(target)}{formatMoney(total)}</strong>
            <p className="mt-1 text-muted">{hidden > 0 && `含其他筛选下 ${hidden} 笔。`}费用和备注对行程成员可见</p>
          </div>
          <Button type="button" variant="primary" className="shrink-0" isDisabled={busy || !!problem || !selected.length}
            onPress={() => void submit()}>{busy ? '处理中…' : `导入 ${selected.length} 笔`}</Button>
        </div>
        {(problem || failed) && <p className="text-danger mt-2" role="alert">{problem || '未能确认入账，请刷新行程核对后重试'}</p>}
      </Modal.Footer>
    </>
  );
}
