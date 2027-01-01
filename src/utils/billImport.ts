import { z } from 'zod';
import { currencySchema } from '../types/currency.ts';
import type { ImportExpense } from '../types/expenseImport.ts';
import type { ExpenseCategory } from '../types/trip.ts';
import { readBillFile } from './billFile.ts';
import { EXPENSE_CATEGORIES } from './expense.ts';

const headers = {
  excel: ['日期', '时间', '金额', '币种', '分类', '备注'],
  wechat: ['交易时间', '交易类型', '交易对方', '商品', '收/支', '金额(元)', '当前状态', '交易单号'],
  alipay: ['交易时间', '交易分类', '交易对方', '商品说明', '收/支', '金额', '交易状态', '交易订单号'],
};
type Source = keyof typeof headers;

export interface BillLine {
  line: number;
  expense: ImportExpense;
  review?: string;
  partial?: boolean;
}

export interface BillPreview {
  source: Source;
  lines: BillLine[];
  skipped: { line: number; reason: string }[];
}

function guessCategory(description: string): ExpenseCategory {
  if (/餐饮|美食|餐厅|饭店|外卖|咖啡|奶茶|火锅/.test(description)) return 'food';
  if (/出行|交通|滴滴|打车|地铁|火车|高铁|铁路|航空|机票|加油|停车/.test(description)) return 'transport';
  if (/酒店|住宿|宾馆|民宿|客栈/.test(description)) return 'hotel';
  if (/门票|景区/.test(description)) return 'ticket';
  if (/娱乐|电影|演出/.test(description)) return 'entertainment';
  if (/购物|商场|超市|便利店|百货|服饰/.test(description)) return 'shopping';
  return 'other';
}

async function digest(input: string | ArrayBuffer) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

function parseDateTime(value: string, time: string) {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](.+))?$/.exec(value);
  if (!match) return;
  const date = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
  const clock = (time || match[4] || '00:00').replace(/^\d{4}-\d\d-\d\d /, '');
  const hm = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(clock);
  if (!z.iso.date().safeParse(date).success || !hm || Number(hm[1]) > 23) return;
  return { date, time: `${hm[1].padStart(2, '0')}:${hm[2]}` };
}

export function billAmount(value: string) {
  const text = value.replace(/^[¥￥]\s*/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return 0;
  const amount = Number(text.replaceAll(',', ''));
  return amount > 0 && amount <= 9_999_999 ? amount : 0;
}

export async function parseBill(file: File, tripId: string): Promise<BillPreview> {
  const { sheet, rows, bytes, excel } = await readBillFile(file);
  const sources: Source[] = excel ? (sheet === '账单' ? ['excel', 'wechat'] : ['wechat']) : ['wechat', 'alipay'];
  let source: Source | undefined;
  let columns: string[] = [];
  const start = rows.slice(0, 100).findIndex(({ cells }) => {
    columns = cells.map(s => s.replace(/[\s\uFEFF]/g, '').replace('（', '(').replace('）', ')').replace('收/支出', '收/支'));
    source = sources.find(key => headers[key].every(name => columns.includes(name)));
    return !!source;
  });
  if (!source || start < 0) {
    const names = new Set(rows.slice(0, 100).flatMap(row => row.cells));
    const missing = sources.map(key => headers[key].filter(name => !names.has(name))).sort((a, b) => a.length - b.length)[0];
    throw new Error(`未识别表头，请使用微信、支付宝个人账单或下载的 Excel 模板。请检查列名：${missing.join('、')}`);
  }
  if (headers[source].some(name => columns.indexOf(name) !== columns.lastIndexOf(name))) {
    throw new Error('存在重复列名，请核对账单表头');
  }
  if (!crypto.subtle) throw new Error('请使用 HTTPS 或 localhost 打开行程，以便在本机查重');
  const fileKey = await digest(bytes);
  const custom = source === 'excel';
  const wechat = source === 'wechat';
  const result: BillPreview = { source, lines: [], skipped: [] };
  const seen = new Set<string>();
  for (const { line, cells, formula } of rows.slice(start + 1)) {
    if (!cells.some(Boolean)) continue;
    const read = (name: string) => cells[columns.indexOf(name)] || '';
    const skip = (reason: string) => result.skipped.push({ line, reason });
    if (formula) { skip('含公式，请粘贴为值'); continue; }
    const status = read(wechat ? '当前状态' : '交易状态');
    const kind = read(wechat ? '交易类型' : '交易分类');
    if (!custom) {
      if (/退款|退回/.test(kind)) { skip('退款流水，请核对原账'); continue; }
      if (read('收/支') !== '支出') { skip('非支出'); continue; }
      if (/关闭|失败|撤销|已取消|已退还|已全额退款|全额退回/.test(status)) { skip('未成交或已退还'); continue; }
    }
    const amount = billAmount(read(wechat ? '金额(元)' : '金额'));
    if (!amount) { skip('金额须为 0.01 至 9,999,999，最多两位小数'); continue; }
    const timestamp = parseDateTime(read(custom ? '日期' : '交易时间'), custom ? read('时间') : '');
    if (!timestamp) { skip('日期或时间无效'); continue; }
    const currency = currencySchema.safeParse(custom ? read('币种').toUpperCase() || 'CNY' : 'CNY');
    if (!currency.success) { skip('不支持该币种'); continue; }
    const note = custom ? read('备注') : [...new Set([read('交易对方'), read(wechat ? '商品' : '商品说明')])]
      .filter(s => s && s !== '/').join(' · ');
    if (note.length > 500) { skip('备注超过 500 字，请缩短'); continue; }
    const category = custom
      ? EXPENSE_CATEGORIES.find(item => item.label === (read('分类') || '其他'))?.id
      : guessCategory(kind + note);
    if (!category) { skip('分类无效，请选择模板中的分类'); continue; }
    let partial = false;
    let review: string | undefined;
    if (!custom) {
      const refunded = billAmount(status.match(/退款\s*[(（]?\s*[¥￥]?\s*([\d,.]+)/)?.[1] ?? '');
      if (/部分退款|部分退回/.test(status) || (refunded > 0 && refunded < amount)) {
        partial = true;
        review = '部分退款，请填写实付净额';
      } else if (/退款|退回/.test(status)) {
        skip('退款交易，请核对原账');
        continue;
      } else if (/转账|红包/.test(kind) || !/^(支付成功|交易成功|已支付|已完成|交易完成|交易结束)$/.test(status)) {
        review = `请核对${kind || '交易'}（${status || '未知状态'}）`;
      }
    }
    const order = custom ? '' : read(wechat ? '交易单号' : '交易订单号');
    const key = /^[a-zA-Z0-9_-]{6,}$/.test(order) ? order : `${fileKey}:${line}`;
    const id = `imp_${source}_${await digest(JSON.stringify([tripId, source, key]))}`;
    if (seen.has(id)) { skip('文件内交易单号重复'); continue; }
    seen.add(id);
    result.lines.push({ line, review, partial, expense: {
      id, ...timestamp, amount, currency: currency.data, category, note,
    } });
  }
  return result;
}
