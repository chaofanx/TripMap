// Run pnpm build first. This starts a private instance against an in-memory database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { hashPassword } from 'better-auth/crypto';
import { chromium } from 'playwright';
import { createInitialAdminUser } from '../../server/auth.ts';
import { createSampleQuanzhouTrip } from '../../src/data/sampleTrip.ts';
import { createTestDb } from '../helpers/pgliteDb.mjs';

const origin = 'http://127.0.0.1:5187';

async function startApp(db) {
  const socket = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 20 });
  await socket.start();
  const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '5187'], {
    env: {
      ...process.env, NODE_ENV: 'production', APP_ORIGIN: origin, BETTER_AUTH_URL: origin,
      DATABASE_URL_POOLED: `postgresql://postgres@${socket.getServerConn()}/postgres?sslmode=disable`,
      BETTER_AUTH_SECRET: crypto.randomUUID(), APP_ACCESS_CODE: crypto.randomUUID(),
      GITHUB_CLIENT_ID: '', GOOGLE_CLIENT_ID: '',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await socket.stop();
  };
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    if (chunk.toString().includes('Ready')) return stop;
  }
  await stop();
  throw new Error('Next.js 启动失败，请检查生产构建和 5187 端口');
}

test('homepage preview, responsive workspace, arrival, autosave and booking expenses', async t => {
  const { db, prisma } = await createTestDb(t);
  const password = crypto.randomUUID();
  const user = await createInitialAdminUser({
    username: 'tester', displayName: '旅客', credentialHash: await hashPassword(password),
  });
  for (const [id, city] of [['quanzhou', '泉州'], ['hangzhou', '杭州']]) {
    const trip = createSampleQuanzhouTrip();
    trip.travelers = [
      { id: 't1', name: '小泉', color: '#1977DA', userId: user.id },
      { id: 't2', name: '小舟', color: '#D97757' },
    ];
    trip.days.forEach((day, i) => {
      day.date = new Date(Date.now() + 8 * 3600000 + (i - 1) * 86400000).toISOString().slice(0, 10);
    });
    const fields = { id, name: `${city}三日游`, city, cities: [city], startDate: trip.days[0].date };
    const bookings = [
      { id: 'a', title: '酒店', status: 'booked', category: 'hotel', cost: 200, createdAt: 1 },
      { id: 'b', title: '车票', status: 'pending', category: 'transport', cost: 90, createdAt: 2 },
      { id: 'c', title: '门票', status: 'cancelled', category: 'ticket', cost: 90, createdAt: 3 },
    ];
    const checklists = id === 'quanzhou'
      ? [
          {
            id: 'g1',
            title: '行前待办',
            icon: '📋',
            items: [
              { id: 'i1', text: '预订去程和返程火车票并提前确认站台与检票口信息', done: false },
              { id: 'i2', text: '检查身份证和驾驶证', done: true },
            ],
          },
          {
            id: 'g2',
            title: '证件与随身物品',
            icon: '🧳',
            items: [
              { id: 'i3', text: '晴雨两用伞与防晒霜', done: false },
            ],
          },
        ]
      : [];
    await prisma.tripRecord.create({ data: {
      ...fields, workspaceId: user.id, data: { ...trip, ...fields, bookings, checklists, expenses: [] },
    } });
  }

  const stop = await startApp(db);
  try {
    const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
      : { channel: 'chrome' });
    try {
      await checkWorkspace(await browser.newPage({ viewport: { width: 1440, height: 844 } }), password);
      const saved = await prisma.tripRecord.findUniqueOrThrow({ where: { id: 'quanzhou' } });
      const imported = saved.data.expenses.find(e => e.note === '泉州游览门票');
      assert.equal(imported.paidBy, 't2');
      assert.deepEqual(imported.splits, [{ travelerId: 't1', amount: 30.5 }]);
      assert.equal(saved.data.expenses.find(e => e.note === '小店 · 米线').category, 'food');
      assert.equal(saved.data.expenses.find(e => e.note === '轮渡 · 船票').category, 'entertainment');
    } finally {
      await browser.close();
    }
  } finally {
    await stop();
  }
});

async function checkBillImport(page) {
  const modal = page.getByRole('dialog', { name: '导入账单' });
  const open = () => page.getByRole('button', { name: '导入账单', exact: true }).click();
  const file = modal.locator('input[type=file]');
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const csv = {
    name: 'bill.csv', mimeType: 'text/csv',
    buffer: Buffer.from([
      '微信支付账单明细',
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),当前状态,交易单号,支付方式',
      `${date} 10:30:00,商户消费,古城,景区门票,支出,30.50,支付成功,1234567890123456789,PRIVATE_BANK`,
      '2020-12-01 10:30:00,商户消费,PRIVATE_SHOP,其他消费,支出,10,支付成功,2234567890123456789,零钱',
      `${date} 12:30:00,商户消费,午餐,餐饮,支出,100,已退款(￥30.00),3234567890123456789,零钱`,
    ].join('\n')),
  };
  await page.setViewportSize({ width: 1440, height: 844 });
  await open();
  const download = page.waitForEvent('download');
  await modal.getByText('下载 Excel 模板').click();
  const template = await download;
  assert.equal(template.suggestedFilename(), 'TripMap-账单导入模板.xlsx');
  await file.setInputFiles({ name: template.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(await template.path()) });
  await modal.getByText('没有可导入的账目').waitFor();
  await file.setInputFiles(csv);
  await modal.getByText('古城 · 景区门票').waitFor();
  const payer = modal.getByRole('radiogroup', { name: '付款人' }).first();
  assert.equal(await payer.getByText('小泉').getAttribute('aria-checked'), 'true');
  await payer.getByText('小舟').click();
  assert.equal(await modal.getByText(/PRIVATE_SHOP/).count(), 0);
  assert.ok(await modal.getByRole('button', { name: '导入 0 笔' }).isDisabled());
  await modal.getByText('全选可导入 1 笔').click();
  await modal.getByText(/已选 1 笔 · ¥30.5/).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await modal.getByText('行程外 1').click();
  await modal.getByText(/PRIVATE_SHOP/).waitFor();
  await modal.getByText('已选 1', { exact: true }).click();
  await modal.getByText('编辑', { exact: true }).click();
  await modal.getByLabel('备注', { exact: true }).fill('泉州游览门票');
  await modal.getByRole('toolbar', { name: '分摊人' }).last().getByText('小舟').click();
  assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
  const request = page.waitForRequest(req => req.method() === 'POST' && req.postData()?.includes('imp_wechat_'));
  await modal.getByRole('button', { name: '导入 1 笔' }).click();
  const sent = (await request).postData();
  assert.doesNotMatch(sent, /PRIVATE_|1234567890123456789|午餐|古城/);
  await modal.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByText('泉州游览门票', { exact: true }).first().waitFor();
  await open();
  await file.setInputFiles(csv);
  await modal.getByText(/已排除 1 笔/).click();
  await modal.getByText('第 3 行 · 已导入').waitFor();
  await modal.getByLabel('实付净额').fill('70');
  await modal.locator('[data-slot="checkbox"]').filter({ has: page.getByRole('checkbox', { name: '选择第 5 行' }) }).click();
  await modal.getByText(/已选 1 笔 · ¥70/).waitFor();
  await modal.getByRole('button', { name: '关闭' }).click();
  await modal.waitFor({ state: 'hidden' });
}

async function checkWorkspace(page, password) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const link = name => page.getByRole('link', { name, exact: true }).first();
  const go = path => page.goto(origin + path);
  const telemetryScripts = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/_vercel/insights/script.js' || url.pathname === '/_vercel/speed-insights/script.js') {
      // Keep the real SDK registration queues, but don't execute or contact Vercel's collectors.
      telemetryScripts.push({ path: url.pathname, referer: (await route.request().allHeaders()).referer });
      return route.fulfill({ contentType: 'application/javascript', body: '/* local telemetry fixture */' });
    }
    if (url.pathname === '/api/city-cover' || url.pathname.startsWith('/api/amap/')) {
      return route.fulfill({ json: { ok: true, forecastsByCity: {}, covers: {} } });
    }
    return route.continue();
  });

  for (const entry of ['/s/fixture-share-token', '/invite/fixture-invite-code', '/login']) {
    const response = await go(entry);
    assert.equal(response.headers()['referrer-policy'], 'strict-origin');
    await page.waitForLoadState('networkidle');
    assert.equal(telemetryScripts.length, 0, `no telemetry scripts on ${entry}`);
    assert.equal(await page.evaluate(() => Boolean(window.va || window.si)), false);
  }
  await page.locator('input[autocomplete~=username]').fill('tester');
  await page.locator('input[autocomplete=current-password]').fill(password);
  await button('登录').click();
  await page.waitForURL(origin + '/');
  await go('/?fixture=private-query#private-fragment');
  await page.waitForFunction(() => window.vaq?.some(([action]) => action === 'beforeSend')
    && window.siq?.some(([action]) => action === 'beforeSend'));
  await page.waitForLoadState('networkidle');
  assert.ok(telemetryScripts.some(script => script.path === '/_vercel/insights/script.js'));
  assert.ok(telemetryScripts.some(script => script.path === '/_vercel/speed-insights/script.js'));
  assert.ok(telemetryScripts.every(script => !script.referer || script.referer === origin + '/'),
    'telemetry script Referer must be origin-only');
  const filtered = await page.evaluate(() => {
    const analytics = window.vaq.findLast(([action]) => action === 'beforeSend')[1];
    const speed = window.siq.findLast(([action]) => action === 'beforeSend')[1];
    return {
      analyticsHome: analytics({ type: 'pageview', url: location.href }),
      speedHome: speed({ type: 'vital', url: location.href, route: '/' }),
      analyticsShare: analytics({ type: 'pageview', url: location.origin + '/s/fixture-share' }),
      speedShare: speed({ type: 'vital', url: location.origin + '/s/fixture-share', route: '/s/[token]' }),
      analyticsCustom: analytics({ type: 'event', url: location.href }),
    };
  });
  assert.deepEqual(filtered, {
    analyticsHome: { type: 'pageview', url: origin + '/' },
    speedHome: { type: 'vital', url: origin + '/', route: '/' },
    analyticsShare: null,
    speedShare: null,
    analyticsCustom: null,
  });

  for (const city of ['杭州', '泉州']) {
    await button(`预览行程 ${city}三日游`).click();
    await page.locator('main h1').filter({ hasText: city }).waitFor();
  }
  const hero = page.locator('main section a[href="/trip/quanzhou/plan"]').first();
  assert.ok((await hero.boundingBox()).height >= 320);
  const download = page.waitForEvent('download');
  await button('备份全部行程').click();
  const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  assert.equal(backup.trips.length, 2);

  const path = '/trip/quanzhou/plan';
  await button('继续规划').click();
  await page.waitForURL(origin + path);
  // Even if the scripts survived a client navigation, their live-location guard blocks stale home events.
  assert.equal(await page.evaluate(() => {
    const analytics = window.vaq?.findLast(([action]) => action === 'beforeSend')?.[1];
    const speed = window.siq?.findLast(([action]) => action === 'beforeSend')?.[1];
    return (analytics?.({ type: 'pageview', url: location.origin + '/' }) ?? null) === null
      && (speed?.({ type: 'vital', url: location.origin + '/', route: '/' }) ?? null) === null;
  }), true);
  await page.locator('main aside').waitFor({ state: 'attached' });
  await button('分享/导出').click();
  const printDialog = page.getByRole('dialog', { name: '导出行程' });
  const pickPrintOption = label => printDialog.getByText(label, { exact: true }).click();
  await pickPrintOption('精简');
  await pickPrintOption('黑白');
  const preview = printDialog.locator('[data-print-color="mono"]');
  const front = preview.locator('[aria-label="封面"]');
  await front.waitFor();
  assert.equal(await front.locator('circle').first().evaluate(el => getComputedStyle(el).fill), 'rgb(119, 119, 119)');
  await pickPrintOption('连续排版');
  await preview.locator('[data-flow-day] + [data-flow-day]').first().waitFor();
  const printRoot = page.locator('#tripmap-a4-print-root');
  assert.equal(await printRoot.locator('[data-print-color="mono"]').count(), await preview.count());
  await pickPrintOption('按天分页');
  assert.equal(await preview.locator('[data-flow-day]').count(), 0);
  await pickPrintOption('贴票手账');
  await preview.locator('[aria-label="封面"]').waitFor();
  assert.equal(await preview.locator('[aria-label="封底"]').count(), 1);
  assert.ok(await preview.locator('[data-binding-marks]').count() > 0);
  assert.equal(await preview.locator('[aria-label="左侧票据页"]').count(), 0);
  await pickPrintOption('双面打印');
  const leftPage = preview.locator('[aria-label="左侧票据页"]').first();
  await leftPage.waitFor();
  assert.equal(await leftPage.getAttribute('data-left-style'), 'frame');
  await pickPrintOption('点阵');
  assert.equal(await leftPage.getAttribute('data-left-style'), 'grid');
  await pickPrintOption('纯框');
  assert.equal(await leftPage.getAttribute('data-left-style'), 'minimal');
  assert.ok(await leftPage.locator('.tripmap-day-dot').count() === 1);
  await pickPrintOption('左页页眉');
  assert.equal(await leftPage.locator('.tripmap-day-dot').count(), 0);
  await pickPrintOption('左页页眉');
  assert.equal(await leftPage.locator('.tripmap-day-dot').count(), 1);
  await pickPrintOption('A5 手账');
  const landscapeSheets = printDialog.locator('[data-print-color="mono"][data-print-orientation="landscape"]');
  await landscapeSheets.first().waitFor();
  const sheetCount = await preview.count();
  assert.equal(await landscapeSheets.count(), sheetCount);
  assert.equal(await printRoot.locator('.tripmap-a4-print-page--landscape').count(), sheetCount);
  const sheetBox = await preview.first().evaluate(el => ({ w: el.style.width, h: el.style.height }));
  assert.deepEqual(sheetBox, { w: '1123px', h: '794px' });
  await button('关闭导出弹窗').click();
  await printDialog.waitFor({ state: 'hidden' });

  const pool = page.locator('main aside');
  const plan = page.locator('main aside + section');
  const map = page.locator('main aside + section + section');
  for (const width of [1440, 1024, 900, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const bottom = width < 1024 ? (await page.locator('nav[aria-label="移动端导航"]').boundingBox()).y : 844;
    const fits = async panel => {
      const box = await panel.boundingBox();
      assert.ok(box && box.width > 0 && box.x + box.width <= width && box.y + box.height <= bottom + 1,
        `${width}px: ${JSON.stringify(box)} exceeds viewport or navigation at ${bottom}`);
    };
    await fits(plan);
    if (width >= 1024) {
      await fits(map);
      assert.equal(await page.locator('nav[aria-label="行程视图"]').isVisible(), true, `${width}px: desktop nav should be visible`);
      assert.equal(await page.locator('nav[aria-label="移动端导航"]').isVisible(), false, `${width}px: mobile nav should be hidden`);
      const headerOverflow = await page.evaluate(() => {
        const header = document.querySelector('nav[aria-label="行程视图"]')?.closest('header');
        return header ? header.scrollWidth > header.clientWidth : true;
      });
      assert.equal(headerOverflow, false, `${width}px: desktop header overflows horizontally`);
    } else {
      assert.equal(await page.locator('nav[aria-label="移动端导航"]').isVisible(), true, `${width}px: mobile nav should be visible`);
      assert.equal(await page.locator('nav[aria-label="行程视图"]').isVisible(), false, `${width}px: desktop nav should be hidden`);
      const navHeight = (await page.locator('nav[aria-label="移动端导航"]').boundingBox()).height;
      assert.ok(navHeight >= 64, `${width}px: mobile nav height ${navHeight} < 64`);
    }
    await button('添加地点').click();
    await pool.waitFor();
    await fits(pool);
    await button('收起候选池').click();
    await pool.waitFor({ state: 'hidden' });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const homeRsc = url => url.origin === origin && url.pathname === '/' && url.searchParams.has('_rsc');
  // Network idle can precede hydration. Wait for the home payload, not just
  // Next's route-tree probe, before measuring tab requests or return latency.
  const openPlanWithHomePrefetched = async () => {
    // The previous page may still have a home request in flight.
    await page.goto(origin + path, { waitUntil: 'commit' });
    const home = await page.waitForEvent('requestfinished', request =>
      homeRsc(new URL(request.url())) && !request.headers()['next-router-segment-prefetch']);
    assert.ok((await home.response())?.ok(), 'home prefetch should succeed');
    await page.waitForLoadState('networkidle');
  };
  await openPlanWithHomePrefetched();
  const rscRequests = [];
  const onRsc = req => {
    const u = new URL(req.url());
    if (u.origin === origin && u.searchParams.has('_rsc')) rscRequests.push(u.pathname + u.search);
  };
  page.on('request', onRsc);
  for (const label of ['地图', '候选', '日程', '费用']) {
    await page.locator('nav[aria-label="移动端导航"] a', { hasText: label }).click();
  }
  await page.locator('nav[aria-label="移动端导航"] button', { hasText: '更多' }).click();
  await page.getByRole('menuitem', { name: '交通' }).click();
  await page.waitForURL('**/transports');
  await page.locator('nav[aria-label="移动端导航"] button', { hasText: '更多' }).click();
  await page.getByRole('menuitem', { name: '预订与酒店' }).click();
  await page.waitForURL('**/bookings');
  await page.locator('nav[aria-label="移动端导航"] button', { hasText: '更多' }).click();
  await page.getByRole('menuitem', { name: '行前清单' }).click();
  await page.waitForURL('**/lists');
  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '日程' }).click();
  await page.waitForURL('**/plan');
  await page.goBack();
  await page.waitForURL('**/lists');
  await page.waitForTimeout(100);
  page.off('request', onRsc);
  assert.deepEqual(rscRequests, [], `in-trip tab switches should not trigger _rsc requests: ${JSON.stringify(rscRequests)}`);

  await go(path);
  await button('标记已到达').click();
  await page.getByText(/同行 1\//).first().waitFor();
  await go(path);
  await page.getByText(/同行 1\//).first().waitFor();
  await link('地图').click();
  await map.waitFor();
  assert.equal((await map.boundingBox()).width, 390);

  await page.setViewportSize({ width: 1440, height: 844 });
  await go(path);
  await map.waitFor();
  const mapBox = await map.boundingBox();
  const planBox = await plan.boundingBox();
  assert.equal(mapBox.x, 0);
  assert.equal(mapBox.width, 1440);
  assert.equal(planBox.x, 16);
  assert.ok(planBox.y > mapBox.y);
  assert.ok(planBox.y + planBox.height < mapBox.y + mapBox.height);

  await button('添加地点').click();
  await pool.waitFor();
  const poolBox = await pool.boundingBox();
  assert.ok(poolBox.x > planBox.x + planBox.width);
  assert.equal(Math.round(poolBox.x + poolBox.width), 1440 - 16);

  await button('AI 助手').click();
  const assistant = page.locator('section[aria-label="AI 助手"]');
  await assistant.waitFor();
  assert.equal(await assistant.getByText('发现附近活动').count(), 0);
  const drawer = await assistant.boundingBox();
  assert.equal(drawer.x + drawer.width, 1440);
  assert.ok(drawer.width >= 399 && drawer.width <= 400 && drawer.height >= 780);
  await page.waitForFunction(() => {
    const el = document.querySelector('main aside');
    return Boolean(el && el.getBoundingClientRect().right <= 1440 - 400 + 1);
  });
  await button('收起 AI 助手').click();
  await button('收起候选池').click();
  await button('当日设置与路线工具').click();
  await page.getByPlaceholder('当日主题...').first().fill('测试快速返回首页');
  await page.route('**/api/trips/quanzhou/save', route => route.fulfill({
    status: 503, json: { ok: false, error: '模拟暂时保存失败' },
  }), { times: 1 });
  await link('返回首页').click();
  await button('重试保存').waitFor();
  assert.equal(page.url(), origin + path);
  await link('返回首页').click();
  await page.waitForURL(origin + '/');
  await openPlanWithHomePrefetched();
  await page.getByText('测试快速返回首页').first().waitFor();

  const delayHomeRsc = async route => {
    await new Promise(resolve => setTimeout(resolve, 1200));
    await route.continue().catch(() => {});
  };
  await page.route(homeRsc, delayHomeRsc);
  let navStarted = Date.now();
  await link('返回首页').click();
  await page.locator('main h1').filter({ hasText: /下一站/ }).waitFor({ timeout: 700 });
  assert.ok(Date.now() - navStarted < 700, 'home icon should render prefetched home immediately');
  assert.equal(page.url(), origin + '/');
  await page.unroute(homeRsc, delayHomeRsc);

  await openPlanWithHomePrefetched();
  await page.route(homeRsc, delayHomeRsc);
  await page.getByRole('button', { name: /切换行程/ }).first().click();
  navStarted = Date.now();
  await page.getByText('返回全部行程').click();
  await page.locator('main h1').filter({ hasText: /下一站/ }).waitFor({ timeout: 700 });
  assert.ok(Date.now() - navStarted < 700, 'switcher home item should render prefetched home immediately');
  assert.equal(page.url(), origin + '/');
  await page.unroute(homeRsc, delayHomeRsc);

  await go('/trip/quanzhou/lists');
  await page.locator('main h1').filter({ hasText: '旅行清单' }).waitFor();
  assert.equal(await page.locator('main h1').count(), 1);
  const firstCardBox = await page.locator('main .grid > *').first().boundingBox();
  assert.ok(firstCardBox && firstCardBox.width >= 500, `checklist card too narrow: ${JSON.stringify(firstCardBox)}`);
  await page.waitForLoadState('networkidle');
  await page.locator('[data-slot="checkbox"]').filter({ has: page.getByRole('checkbox', { name: '晴雨两用伞与防晒霜' }) }).click();
  await page.getByText('1/1').first().waitFor();
  await link('返回首页').click();
  await page.locator('main h1').filter({ hasText: /下一站/ }).waitFor();
  await page.getByText('2/3 (67%)').waitFor();

  await go('/trip/quanzhou/bookings');
  await page.getByRole('button', { name: /同步 .*笔已订费用入账/ }).click();
  await page.getByText(/已将 1 笔/).first().waitFor();
  await go('/trip/quanzhou/bookings');
  await page.getByText(/正式预订清单 · 3/).first().waitFor();
  await page.getByText(/已计入账单/).first().waitFor();
  await go('/trip/quanzhou/costs');
  await page.getByText(/1 笔/).first().waitFor();
  await checkBillImport(page);
  const getDesktopActive = () => page.evaluate(() =>
    Array.from(document.querySelectorAll('nav[aria-label="行程视图"] a'))
      .filter(el => el.className.includes('bg-surface') && el.getAttribute('aria-current') === 'page')
      .map(el => el.textContent?.trim())
  );
  const getMobileActive = () => page.evaluate(() =>
    Array.from(document.querySelectorAll('nav[aria-label="移动端导航"] a, nav[aria-label="移动端导航"] button'))
      .filter(el => el.className.includes('text-accent') && el.getAttribute('aria-current') === 'page')
      .map(el => el.textContent?.trim())
  );
  const assertDesktopActive = async expected => {
    await page.waitForFunction(exp => {
      const active = Array.from(document.querySelectorAll('nav[aria-label="行程视图"] a'))
        .filter(el => el.className.includes('bg-surface') && el.getAttribute('aria-current') === 'page')
        .map(el => el.textContent?.trim());
      return active.length === 1 && active[0] === exp;
    }, expected, { timeout: 3000 }).catch(() => {});
    assert.deepEqual(await getDesktopActive(), [expected]);
  };
  const assertMobileActive = async expected => {
    await page.waitForFunction(exp => {
      const items = Array.from(document.querySelectorAll('nav[aria-label="移动端导航"] a, nav[aria-label="移动端导航"] button'));
      const active = items
        .filter(el => el.className.includes('text-accent') && el.getAttribute('aria-current') === 'page')
        .map(el => el.textContent?.trim());
      if (active.length !== 1 || active[0] !== exp) return false;
      return items.every(el => {
        const cs = getComputedStyle(el);
        const isActive = el.getAttribute('aria-current') === 'page';
        return cs.borderRadius === '12px' && (isActive ? cs.backgroundColor !== 'rgba(0, 0, 0, 0)' : cs.backgroundColor === 'rgba(0, 0, 0, 0)');
      });
    }, expected, { timeout: 3000 }).catch(() => {});
    assert.deepEqual(await getMobileActive(), [expected]);
    const styles = await page.evaluate(() =>
      Array.from(document.querySelectorAll('nav[aria-label="移动端导航"] a, nav[aria-label="移动端导航"] button')).map(el => {
        const cs = getComputedStyle(el);
        return {
          text: el.textContent?.trim(),
          active: el.getAttribute('aria-current') === 'page',
          bg: cs.backgroundColor,
          radius: cs.borderRadius,
        };
      })
    );
    for (const item of styles) {
      assert.equal(item.radius, '12px', `mobile tab ${item.text} radius mismatch: ${JSON.stringify(item)}`);
      if (item.active) {
        assert.notEqual(item.bg, 'rgba(0, 0, 0, 0)', `active tab ${item.text} should have pill bg: ${JSON.stringify(item)}`);
      } else {
        assert.equal(item.bg, 'rgba(0, 0, 0, 0)', `inactive tab ${item.text} should have transparent bg: ${JSON.stringify(item)}`);
      }
    }
  };

  await page.setViewportSize({ width: 1440, height: 844 });
  await go(path);
  await page.waitForLoadState('networkidle');
  await assertDesktopActive('排程');
  await page.locator('nav[aria-label="行程视图"] a', { hasText: '费用' }).click();
  await page.waitForURL('**/costs');
  await assertDesktopActive('费用');
  await page.goBack();
  await page.waitForURL('**/plan');
  await assertDesktopActive('排程');

  await page.locator('nav[aria-label="行程视图"] a', { hasText: '费用' }).click();
  await page.waitForURL('**/costs');
  await assertDesktopActive('费用');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '日程' }).click();
  await page.waitForURL('**/plan');
  await assertMobileActive('日程');

  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '地图' }).click();
  await page.waitForURL('**/plan?pane=map');
  await assertMobileActive('地图');
  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '候选' }).click();
  await page.waitForURL('**/plan?pane=pool');
  await assertMobileActive('候选');
  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '费用' }).click();
  await page.waitForURL('**/costs');
  await assertMobileActive('费用');
  await page.locator('nav[aria-label="移动端导航"] button', { hasText: '更多' }).click();
  await page.getByRole('menuitem', { name: '交通' }).click();
  await page.waitForURL('**/transports');
  await assertMobileActive('更多');
  await page.locator('nav[aria-label="移动端导航"] a', { hasText: '日程' }).click();
  await page.waitForURL('**/plan');
  await assertMobileActive('日程');

  await page.setViewportSize({ width: 700, height: 844 });
  await page.locator('header:visible button[aria-label="账号设置"]').click();
  const dialog = page.locator('[role="dialog"]').first();
  await dialog.waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector('[role="dialog"]');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const radius = parseFloat(getComputedStyle(el).borderBottomLeftRadius);
    return radius > 0 && rect.bottom < 824;
  }, null, { timeout: 3000 });
  const tabletModal = await page.evaluate(() => {
    const el = document.querySelector('[role="dialog"]');
    const rect = el.getBoundingClientRect();
    return { bottom: rect.bottom, radius: parseFloat(getComputedStyle(el).borderBottomLeftRadius) };
  });
  assert.ok(tabletModal.radius > 0, `700px modal should keep rounded bottom corners: ${JSON.stringify(tabletModal)}`);
  assert.ok(tabletModal.bottom < 824, `700px modal should stay centered above bottom: ${JSON.stringify(tabletModal)}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => {
    const el = document.querySelector('[role="dialog"]');
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return Math.round(rect.width) === 390 && rect.bottom >= 843 && getComputedStyle(el).borderBottomLeftRadius === '0px';
  }, null, { timeout: 3000 });
  const phoneModal = await page.evaluate(() => {
    const el = document.querySelector('[role="dialog"]');
    const rect = el.getBoundingClientRect();
    return { width: Math.round(rect.width), bottom: rect.bottom, radius: getComputedStyle(el).borderBottomLeftRadius };
  });
  assert.equal(phoneModal.width, 390);
  assert.ok(phoneModal.bottom >= 843, `390px modal should dock to bottom: ${JSON.stringify(phoneModal)}`);
  assert.equal(phoneModal.radius, '0px');
  await button('完成').click();
  await dialog.waitFor({ state: 'hidden' });
  await checkAssistantSearch(page);
  assert.deepEqual(errors, []);
}

async function checkJevImport(page, date) {
  const calls = [];
  await page.route('**/api/bills/classify', route => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (calls.length === 1) return route.fulfill({ json: { categories: ['food', 'transport'] } });
    if (calls.length === 2) return route.fulfill({ json: { categories: ['shopping', 'entertainment'] } });
    return route.fulfill({ json: {
      categories: body.descriptions.map(desc =>
        desc === '小店 · 米线' ? 'food' : desc === '轮渡 · 船票' ? 'ticket' : 'other'),
      confidences: body.descriptions.map(desc =>
        desc === '小店 · 米线' ? 0.95 : desc === '轮渡 · 船票' ? 0.45 : 0.9),
    } });
  });
  await page.goto(origin + '/trip/quanzhou/costs');
  await page.getByRole('button', { name: '导入账单', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '导入账单' });
  await modal.getByText(/自动发送给管理员配置的 Jev 服务/).waitFor();
  await modal.locator('input[type=file]').setInputFiles({
    name: 'bill.csv', mimeType: 'text/csv',
    buffer: Buffer.from([
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),当前状态,交易单号,支付方式',
      `${date} 12:34:00,商户消费,小店,米线,支出,15,支付成功,9876543210,PRIVATE`,
      '2020-01-01 10:00:00,商户消费,轮渡,船票,支出,22,支付成功,1234567890,PRIVATE',
    ].join('\n')),
  });
  await modal.getByText(/Jev 已为 2 笔/).waitFor();
  assert.deepEqual(calls[0], { descriptions: ['小店 · 米线', '轮渡 · 船票'] });
  await modal.getByText('餐饮', { exact: true }).waitFor();
  await modal.getByRole('button', { name: 'Jev 重新分类' }).click();
  await modal.getByText(/Jev 已重新分类 2 笔/).waitFor();
  assert.deepEqual(calls[1], { descriptions: ['小店 · 米线', '轮渡 · 船票'] });
  await modal.getByText('购物', { exact: true }).waitFor();
  await modal.getByText('全选可导入 1 笔').click();
  await modal.getByText('行程外 1').click();
  await modal.getByText('娱乐', { exact: true }).waitFor();
  await modal.getByText('全选可导入 1 笔').click();
  await modal.getByRole('button', { name: '导入 2 笔' }).click();
  await modal.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Jev 分类', exact: true }).click();
  const reclassifyModal = page.getByRole('dialog', { name: 'Jev 重新分类账单' });
  await reclassifyModal.getByRole('button', { name: /一键用 Jev 分类/ }).click();
  await reclassifyModal.getByText(/低置信度 45% · 请核对/).waitFor();
  await reclassifyModal.getByText(/置信度 95%/).waitFor();
  await reclassifyModal.getByRole('button', { name: '应用 1 笔分类' }).click();
  await reclassifyModal.waitFor({ state: 'hidden' });
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.getByText(/小店 · 米线/).first().waitFor();
}

async function checkAssistantSearch(page) {
  await page.setViewportSize({ width: 1440, height: 844 });
  const openSettings = async () => {
    await page.locator('header:visible button[aria-label="账号设置"]').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('服务配置', { exact: true }).click();
    await dialog.getByText('LLM 模型', { exact: true }).click();
  };
  const save = async () => {
    await page.getByText('保存并应用', { exact: true }).click();
    await page.locator('#service-qianfan-key').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '关闭账号设置' }).click();
  };
  const jevImagesCheckbox = () => page.getByRole('checkbox', { name: /启用实验性图像与 Box 定位/ });
  const toggleJevImages = async (wantChecked) => {
    const box = jevImagesCheckbox();
    if ((await box.isChecked()) !== wantChecked) {
      await page.locator('[data-slot="checkbox"]').filter({ has: box }).locator('[data-slot="checkbox-content"]').click();
    }
    assert.equal(await box.isChecked(), wantChecked);
  };

  let billMatchMode = 'empty';
  await page.route('**/api/jev/**', route => {
    const url = new URL(route.request().url());
    const body = route.request().postDataJSON() ?? {};
    if (url.pathname === '/api/jev/schedule-risks') {
      const firstStopId = body.stops?.[0]?.stopId;
      return route.fulfill({ json: {
        risksByStopId: firstStopId ? {
          [firstStopId]: [{ kind: 'booking_hint', message: 'Jev 提示：备注提及预约或购票要求，建议核实并勾选「需预约」' }],
        } : {},
      } });
    }
    if (url.pathname === '/api/jev/search-triage') {
      const items = (body.items ?? []).map((item, idx) => idx === 0
        ? {
            id: item.id,
            relevant: 0.95,
            qualityScore: 3,
            ...(body.mode === 'inspect' ? { closureAlert: 0.92, bookingHint: 0.88 } : {}),
            filtered: false,
          }
        : { id: item.id, relevant: 0.12, qualityScore: 0.4, filtered: true });
      return route.fulfill({ json: { items } });
    }
    if (url.pathname === '/api/jev/privacy-scan') {
      return route.fulfill({ json: {
        findings: [{ id: 'mock_privacy', label: '地点备注 · 开元寺', kind: 'secret', score: 0.91, snippet: '测试门锁提示' }],
      } });
    }
    if (url.pathname === '/api/jev/bill-match') {
      if (billMatchMode === 'match' && body.items?.length) {
        const first = body.items[0];
        const dupId = first.duplicateCandidates?.[0]?.id;
        const bkId = first.bookingCandidates?.[0]?.id;
        if (dupId || bkId) {
          return route.fulfill({ json: {
            matches: [{
              line: first.line,
              ...(dupId ? { duplicateOf: { id: dupId, score: 0.91 } } : {}),
              ...(bkId ? { booking: { id: bkId, score: 0.9 } } : {}),
            }],
          } });
        }
      }
      return route.fulfill({ json: { matches: [] } });
    }
    return route.fulfill({ json: {} });
  });

  await openSettings();
  await page.locator('#service-llm-url').fill('https://models.example/v1');
  await page.locator('#service-llm-key').fill('fixture-llm');
  await page.locator('#service-llm-model').fill('fixture');
  await page.locator('#service-qianfan-key').fill('fixture-key-1234');
  assert.equal(await page.locator('#service-jev-url').inputValue(), 'https://api.typesafe.ai/v1');
  assert.equal(await page.locator('#service-jev-model').inputValue(), 'jev-1.16.0');
  await page.locator('#service-jev-key').fill('fixture-jev-5678');
  assert.equal(await jevImagesCheckbox().isChecked(), false);
  await save();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await openSettings();
  assert.equal(await page.locator('#service-qianfan-key').inputValue(), '');
  assert.match(await page.locator('#service-qianfan-key').getAttribute('placeholder'), /••••1234/);
  assert.equal(await page.locator('#service-jev-key').inputValue(), '');
  assert.match(await page.locator('#service-jev-key').getAttribute('placeholder'), /••••5678/);
  await page.locator('#service-jev-url').fill('https://gateway.example/ai/v1/');
  await page.locator('#service-jev-model').fill('custom/jev');
  await page.getByText('保存并应用', { exact: true }).click();
  await page.getByText('更换 Jev 地址时，请重新填写或清除分类密钥', { exact: true }).first().waitFor();
  await page.locator('#service-jev-key').fill('fixture-gateway-9012');
  await toggleJevImages(true);
  await save();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await openSettings();
  assert.equal(await page.locator('#service-jev-url').inputValue(), 'https://gateway.example/ai/v1');
  assert.equal(await page.locator('#service-jev-model').inputValue(), 'custom/jev');
  assert.match(await page.locator('#service-jev-key').getAttribute('placeholder'), /••••9012/);
  assert.equal(await jevImagesCheckbox().isChecked(), true);
  await page.locator('#service-jev-model').fill('custom/jev-2');
  await save();

  // Verify silent cached Jev schedule-risk badge on the plan timeline
  await page.getByText(/Jev 提示：备注提及预约或购票要求/).first().waitFor();

  // Verify automatic share privacy scan in 分享/导出 -> 公开分享
  await page.getByRole('button', { name: '分享/导出', exact: true }).first().click();
  const printDialog = page.getByRole('dialog', { name: '导出行程' });
  await printDialog.getByText('公开分享', { exact: true }).click();
  await printDialog.getByText('检测到 1 处可能包含隐私信息').waitFor();
  await printDialog.getByText('疑似密码/凭据').waitFor();
  await page.getByRole('button', { name: '关闭导出弹窗', exact: true }).click();
  await printDialog.waitFor({ state: 'hidden' });

  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const url = 'https://city.example/festival';
  const venue = '古城展馆';
  await page.route('**/api/assistant/search', route => route.fulfill({ json: { sources: [
    { title: '古城市集公告', url, snippet: `${date} ${venue}举办古城市集`, publishedAt: '2026-01-01' },
    { title: '2020年旧活动公告', url: 'https://city.example/old', snippet: '往年过期公告', publishedAt: '2020-01-01' },
  ] } }));
  await page.route('**/api/amap/search?*', route => route.fulfill({ json: { source: 'amap', items: [
    { name: venue, source: 'amap', lat: 24.9128, lng: 118.5876, city: '泉州' },
  ] } }));
  const requests = [];
  await page.route('**/api/assistant/chat', route => {
    requests.push(route.request().postDataJSON());
    const step = requests.length;
    const input = step === 1 ? { dayNumber: 2, city: '泉州' } : {
      title: '古城市集', venue, city: '泉州', dayNumber: 2, sourceId: 1, dateEvidence: date,
      startDate: date, endDate: date, afterStopId: null, visitStart: '07:00', visitEnd: step === 2 ? '09:30' : '08:00',
    };
    const parts = step <= 3 ? [
      { type: 'tool-input-available', toolCallId: 'tool-' + step, toolName: step === 1 ? 'discover_events' : 'check_event', input },
    ] : [{ type: 'text-start', id: 'txt' }, { type: 'text-delta', id: 'txt', delta: '活动核对完成' }, { type: 'text-end', id: 'txt' }];
    const chunks = [{ type: 'start' }, { type: 'start-step' }, ...parts, { type: 'finish-step' }, { type: 'finish' }];
    return route.fulfill({ contentType: 'text/event-stream', headers: { 'x-vercel-ai-ui-message-stream': 'v1' },
      body: chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n' });
  });
  await page.getByRole('button', { name: '当日设置与路线工具' }).first().click();
  await page.getByText('行程巡检', { exact: true }).first().waitFor();
  await page.getByText('发现附近活动', { exact: true }).first().click();
  const assistant = page.locator('section[aria-label="AI 助手"]');
  await assistant.getByText('活动核对完成').waitFor();
  for (const name of ['search_web', 'inspect_day', 'discover_events', 'check_event']) assert.ok(requests[0].tools[name]);
  assert.doesNotMatch(JSON.stringify(requests), /fixture-key-1234/);
  await assistant.getByText('Jev 已过滤 1 条过期/无关结果').waitFor();
  await assistant.getByText('1 条搜索来源').click();
  assert.equal(await assistant.getByRole('link', { name: /古城市集公告/ }).getAttribute('href'), url);
  await assistant.getByText(/与前后站点或交通时间冲突/).waitFor();
  assert.equal(await assistant.getByText('预览加入').count(), 1);
  await assistant.getByRole('button', { name: '收起 AI 助手' }).click();
  await checkJevImport(page, date);

  // Verify semantic bill-match duplicate warning in preview without modifying DB
  billMatchMode = 'match';
  await page.getByRole('button', { name: '导入账单', exact: true }).click();
  const matchModal = page.getByRole('dialog', { name: '导入账单' });
  await matchModal.locator('input[type=file]').setInputFiles({
    name: 'match.csv', mimeType: 'text/csv',
    buffer: Buffer.from([
      '交易时间,交易类型,交易对方,商品,收/支,金额(元),当前状态,交易单号,支付方式',
      `${date} 18:00:00,商户消费,海边客栈,住宿尾款,支出,205,支付成功,5555555555,PRIVATE`,
    ].join('\n')),
  });
  await matchModal.getByText(/Jev 疑似与已有账目.*重复 · 请单独勾选/).waitFor();
  assert.ok(await matchModal.getByRole('button', { name: '全选可导入 0 笔' }).isDisabled());
  await matchModal.getByRole('button', { name: '关闭' }).click();
  await matchModal.waitFor({ state: 'hidden' });

  // Verify zero-LLM 快速巡检 modal when Qianfan + Jev are configured without LLM
  await page.goto(origin + '/trip/quanzhou/plan');
  await openSettings();
  await page.getByRole('button', { name: '清除已保存的密钥', exact: true }).click();
  await save();
  await page.getByRole('button', { name: '当日设置与路线工具' }).first().click();
  assert.equal(await page.getByText('发现附近活动', { exact: true }).count(), 0);
  await page.getByRole('button', { name: '快速巡检', exact: true }).first().click();
  const inspectDialog = page.getByRole('dialog', { name: /快速巡检/ });
  await inspectDialog.getByText(/未查到公告或检索失败不代表确认开放/).waitFor();
  await inspectDialog.getByText('疑似闭馆/变更').first().waitFor({ timeout: 15000 });
  await inspectDialog.getByText('需预约购票').first().waitFor();
  await inspectDialog.getByText(/Jev 已过滤/).first().waitFor();
  await inspectDialog.getByRole('button', { name: '关闭' }).first().click();
  await inspectDialog.waitFor({ state: 'hidden' });

  // Restore clean final state
  await openSettings();
  assert.equal(await page.locator('#service-jev-model').inputValue(), 'custom/jev-2');
  assert.match(await page.locator('#service-jev-key').getAttribute('placeholder'), /••••9012/);
  assert.equal(await jevImagesCheckbox().isChecked(), true);
  await page.locator('#service-llm-key').fill('fixture-llm');
  await toggleJevImages(false);
  await page.getByText('清除搜索密钥', { exact: true }).click();
  await page.getByText('清除分类密钥', { exact: true }).click();
  await save();
  assert.equal(await page.getByText('发现附近活动', { exact: true }).count(), 0);
  assert.equal(await page.getByText('快速巡检', { exact: true }).count(), 0);
  await openSettings();
  assert.match(await page.locator('#service-qianfan-key').getAttribute('placeholder'), /填写后开启/);
  assert.match(await page.locator('#service-jev-key').getAttribute('placeholder'), /填写后开启/);
  assert.match(await page.locator('#service-llm-key').getAttribute('placeholder'), /已保存/);
  assert.equal(await jevImagesCheckbox().isChecked(), false);
}
