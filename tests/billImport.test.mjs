import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { classifyBill, classifyExistingExpenses } from '../src/services/billClassification.ts';
import { parseBill } from '../src/utils/billImport.ts';
import { reviewBill } from '../src/utils/billReview.ts';

const template = readFileSync('public/TripMap-账单导入模板.xlsx');
const csv = text => parseBill(new File([text], 'bill.csv'), 'trip');
const wechat = '交易时间,交易类型,交易对方,商品,收/支,金额（元）,当前状态,交易单号,备注';
const alipay = '交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,';

test('微信长单号跨导出区间稳定，退款和非支出不混入正常支出', async () => {
  const row = '2027-01-03 09:30:52,商户消费,滴滴,快车,支出,¥100.00,支付成功,20270103012345678912345678901\t,/';
  const file = [
    '\uFEFF微信支付账单', '汇总', wechat, row, row, row.replace('901', '902').replace('支付成功', '已退款(￥30.00)'),
    row.replace('支付成功', '已全额退款'), row.replace('支出', '收入'), row.replace('支付成功', '支付失败'),
  ].join('\r\n');
  const { source, lines, skipped } = await csv(file);
  assert.equal(source, 'wechat');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].line, 4);
  assert.equal(lines[0].expense.category, 'transport');
  assert.equal(lines[0].expense.note, '滴滴 · 快车');
  assert.equal(lines[0].expense.time, '09:30');
  assert.equal(lines[0].expense.amount, 100);
  assert.equal(lines[1].partial, true);
  assert.notEqual(lines[0].expense.id, lines[1].expense.id);
  assert.equal(skipped.length, 4);
  assert.equal((await csv(wechat + '\n' + row.replace('\t', ''))).lines[0].expense.id, lines[0].expense.id);
});

test('微信 Excel 与 CSV 交叉查重，手记与跨日预订只提示候选', async () => {
  const files = unzipSync(template);
  const key = 'xl/worksheets/sheet1.xml';
  const values = '2026-12-15 10:00:00,商户消费,海景酒店,订房,支出,100,支付成功,1234567890123456789,/';
  const cells = ['微信支付账单明细', wechat, values].map((row, i) =>
    `<row r="${i+1}">` + row.split(',').map((s, j) =>
      `<c r="${String.fromCharCode(65 + j)}${i+1}" t="inlineStr"><is><t>${s}</t></is></c>`
    ).join('') + '</row>').join('');
  files[key] = strToU8(strFromU8(files[key]).replace('A1:F1','A1:I3').replace(/<sheetData>.*<\/sheetData>/, `<sheetData>${cells}</sheetData>`));
  const excel = await parseBill(new File([zipSync(files)], 'wechat.xlsx'), 'trip');
  const bill = await csv(wechat + '\n' + values);
  assert.equal(excel.source, 'wechat');
  assert.deepEqual(excel.lines[0].expense, bill.lines[0].expense);
  const trip = {
    days: [{ date: '2027-01-01' }],
    bookings: [{ id: 'hotel', title: '海景酒店', status: 'booked', cost: 100, category: 'hotel' }],
  };
  const pending = reviewBill(excel, trip);
  assert.equal(pending.lines[0].outside, true);
  assert.equal(pending.lines[0].candidate, '海景酒店');
  assert.equal(pending.lines[0].expense.bookingId, undefined);
  const expense = bill.lines[0].expense;
  assert.equal(reviewBill(excel, { ...trip, expenses: [expense] }).lines.length, 0);
  const paid = reviewBill(excel, { ...trip, expenses: [{ ...expense, id: 'manual', bookingId: 'hotel' }] });
  assert.match(paid.lines[0].review, /疑似重复.*已入账/);
  assert.deepEqual(paid.bookings, []);
});

test('支付宝说明区用 CRLF、明细区用 LF 时，逐笔读取并保留原文件行号', async () => {
  const bill = await csv('支付宝交易明细\r\n汇总\r\n\r\n' + [
    alipay,
    '2027-01-01 09:00:00,餐饮美食,早餐店,/,"豆浆\r\n油条",支出,8.00,余额,交易成功,12345678,,,',
    '2027-01-01 10:00:00,交通出行,地铁,/,车票,支出,3.50,余额,交易成功,12345679,,,',
  ].join('\n'));
  assert.equal(bill.source, 'alipay');
  assert.deepEqual(bill.lines.map(({ line, expense }) => [line, expense.amount]), [[5, 8], [7, 3.5]]);
  assert.equal(bill.lines[0].expense.note, '早餐店 · 豆浆\n油条');
  assert.deepEqual(bill.skipped, []);
});

test('支付宝支持带引号的换行、千分位以及 GBK 文件，账号与单号不带入预览', async () => {
  const row = '2027/1/3 12:30,餐饮美食,商家,PRIVATE,"主菜,\n甜品",支出,"1,000.01",银行卡,交易成功,123456789,9999,,';
  const { lines, skipped } = await csv([alipay, row, row.replace('2027/1/3', '2027/2/30')].join('\n'));
  assert.equal(lines[0].expense.note, '商家 · 主菜,\n甜品');
  assert.equal(lines[0].expense.amount, 1000.01);
  assert.equal(lines[0].expense.category, 'food');
  assert.equal(skipped[0].line, 4);
  assert.doesNotMatch(JSON.stringify(lines), /PRIVATE|123456789|银行卡/);
  const gbk = Buffer.from('vbvS18qxvOQsvbvS17fWwOAsvbvS17bUt70sttS3vdXLusUsyczGt8u1w/csytUv1qcsvfC27izK1S+4tr/ut73KvSy9u9LX17TMrCy9u9LXtqm1pbrFLMnMvNK2qbWlusUssbjXoiwKMjAyNy0wMS0wMSAxMDoyMCyyzdL7w8DKsyy16sbMLNXLusUs1OeyzSzWp7P2LDguMDAswePHriy9u9LXs8m5piwxMjM0NTY3OCw5OTg4LCw=', 'base64');
  assert.equal((await csv(gbk)).lines[0].expense.note, '店铺 · 早餐');
});

test('模板只解析账单页，保留真实 Excel 日期、时间、币种，拒绝公式和超精度金额', async () => {
  const read = data => parseBill(new File([data], 'test.xlsx'), 'trip');
  assert.deepEqual((await read(template)).lines, []);
  const files = unzipSync(template);
  const key = 'xl/worksheets/sheet1.xml';
  const rows = ['<v>80.55</v>', '<v>80.55</v>', '<f>40+40</f><v>80</v>', '<v>1.002</v>'].map((v, i) =>
    `<row r="${i+2}"><c r="A${i+2}" s="1"><v>46388</v></c><c r="B${i+2}" s="2"><v>0.5</v></c>` +
    `<c r="C${i+2}">${v}</c><c r="D${i+2}" t="inlineStr"><is><t>HKD</t></is></c></row>`);
  files[key] = strToU8(strFromU8(files[key]).replace('A1:F1','A1:F5').replace('</sheetData>', rows.join('') + '</sheetData>'));
  const { lines, skipped } = await read(zipSync(files));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].expense.date, '2027-01-01');
  assert.equal(lines[0].expense.time, '12:00');
  assert.equal(lines[0].expense.currency, 'HKD');
  assert.notEqual(lines[0].expense.id, lines[1].expense.id);
  assert.match(skipped[0].reason, /公式/);
  assert.match(skipped[1].reason, /金额/);
});

test('Jev 仅发送行程内外未入账的其他类商户与商品，去重、遮掉长号码并按行回填', async t => {
  const row = '2027-01-01 09:00:00,商户消费,小店,米线 123456789,支出,18,支付成功,78901234,/';
  const bill = await csv([wechat, row, row.replace('01-01', '01-02').replace('1234,/', '1235,/'),
    row.replace('米线', '超市').replace('1234,/', '1236,/'),
    row.replace('米线', '已导入').replace('1234,/', '1237,/'),
    row.replace('米线', '未知').replace('1234,/', '1238,/'),
    row.replace('支出', '收入')].join('\n'));
  const trip = { days: [{ date: '2027-01-01' }], expenses: [bill.lines[3].expense] };
  const { signal } = new AbortController();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({ categories: ['food', 'other'] });
  });
  assert.deepEqual([...await classifyBill(bill, trip, signal)], [[2, 'food'], [3, 'food']]);
  assert.equal(bill.lines[0].expense.note, '小店 · 米线 123456789');
  assert.equal((await classifyBill({ ...bill, source: 'excel' }, trip, signal)).size, 0);
  assert.deepEqual(calls, [['/api/bills/classify', { descriptions: ['小店 · 米线', '小店 · 未知'] }]]);
});

test('classifyBill 支持全量重分类（含 Excel 与备注覆盖）且默认不降级为其他', async t => {
  const row = '2027-01-01 09:00:00,餐饮美食,小店,米线 123456789,支出,18,支付成功,78901234,/';
  const bill = await csv([
    wechat,
    row,
    row.replace('米线', '地铁卡').replace('1234,/', '1235,/'),
    row.replace('米线', '未知').replace('1234,/', '1236,/'),
  ].join('\n'));
  const { signal } = new AbortController();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({ categories: ['shopping', 'transport', 'other'] });
  });
  const changes = await classifyBill(
    { ...bill, source: 'excel' },
    { days: [{ date: '2027-01-01' }], expenses: [] },
    signal,
    { mode: 'all', noteOverrides: { 2: '文创店 · 伴手礼 987654321' } }
  );
  assert.deepEqual([...changes], [[2, 'shopping'], [3, 'transport']]);
  assert.deepEqual(calls, [['/api/bills/classify', {
    descriptions: ['文创店 · 伴手礼', '小店 · 地铁卡', '小店 · 未知'],
  }]]);
});

test('classifyExistingExpenses 去重脱敏、支持地点名回退、透传置信度并控制是否降级为其他', async t => {
  const expenses = [
    { id: 'e1', category: 'other', amount: 20, date: '2027-01-01', time: '12:00', note: '老字号 · 牛肉面 12345678', createdAt: 1 },
    { id: 'e2', category: 'food', amount: 30, date: '2027-01-01', time: '13:00', note: 'https://x.test 个人转账', createdAt: 2 },
    { id: 'e3', category: 'other', amount: 50, date: '2027-01-01', time: '14:00', placeId: 'p1', createdAt: 3 },
    { id: 'e4', category: 'other', amount: 10, date: '2027-01-01', time: '15:00', note: '1234567890', createdAt: 4 },
  ];
  const placeNames = new Map([['p1', '开元寺门票处']]);
  const { signal } = new AbortController();
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    return Response.json({
      categories: ['food', 'other', 'ticket'],
      confidences: [0.95, 0.42, 0.88],
    });
  });
  const keepOther = await classifyExistingExpenses(expenses, signal, { placeNames });
  assert.deepEqual([...keepOther], [
    ['e1', { category: 'food', confidence: 0.95 }],
    ['e3', { category: 'ticket', confidence: 0.88 }],
  ]);
  const allowDowngrade = await classifyExistingExpenses(expenses, signal, {
    includeDowngradeToOther: true,
    placeNames,
  });
  assert.deepEqual([...allowDowngrade], [
    ['e1', { category: 'food', confidence: 0.95 }],
    ['e2', { category: 'other', confidence: 0.42 }],
    ['e3', { category: 'ticket', confidence: 0.88 }],
  ]);
  assert.deepEqual(calls[0], ['/api/bills/classify', {
    descriptions: ['老字号 · 牛肉面', '个人转账', '开元寺门票处'],
  }]);
});

test('不接受任意 CSV、加密压缩包或损坏的文件', async () => {
  await assert.rejects(csv('日期,时间,金额,币种,分类,备注'), /表头/);
  await assert.rejects(parseBill(new File([], 'test.zip'), 'trip'), /解压/);
  await assert.rejects(parseBill(new File(['oops'], 'test.xlsx'), 'trip'), /读取/);
});
