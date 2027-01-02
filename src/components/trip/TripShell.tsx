'use client';

import { Button, Dropdown, toast } from '@heroui/react';
import {
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  Compass,
  Ellipsis,
  Home,
  ListChecks,
  Loader2,
  Map as MapIcon,
  PlaneTakeoff,
  Share2,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { importTripsAction, leaveTripAction } from '@/actions/trips';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { logoutSession } from '@/services/authService';
import type { AssistantBridge } from '@/components/assistant/bridge';
import type { SmartImportResult } from '@/services/llmService';
import { compressImageForLlm } from '@/utils/imageCompress';
import { downloadTripJson } from '@/utils/tripFiles';
import {
  isPlainLeftClick,
  navigateTripUrl,
  normalizePlanPane,
  resolveMobileTab,
  resolveTripTab,
  tripSectionHref,
} from '@/utils/tripRoute';
import { CostsIsland } from './CostsIsland';
import { PlanWorkspaceIsland } from './PlanWorkspaceIsland';
import { useTripWorkspace } from './TripWorkspaceContext';

const TransportsIsland = dynamic(
  () => import('./TransportsIsland').then((m) => ({ default: m.TransportsIsland })),
  { loading: () => <div className="p-6 text-center text-xs text-muted">正在加载…</div> }
);
const BookingsIsland = dynamic(
  () => import('./BookingsIsland').then((m) => ({ default: m.BookingsIsland })),
  { loading: () => <div className="p-6 text-center text-xs text-muted">正在加载…</div> }
);
const ListsIsland = dynamic(
  () => import('./ListsIsland').then((m) => ({ default: m.ListsIsland })),
  { loading: () => <div className="p-6 text-center text-xs text-muted">正在加载…</div> }
);

const BatchImportModal = dynamic(
  () => import('@/components/BatchImportModal').then(m => m.BatchImportModal),
  { ssr: false }
);
const PlaceDetailModal = dynamic(
  () => import('@/components/PlaceDetailModal').then((m) => ({ default: m.PlaceDetailModal })),
  { ssr: false }
);
const ExpenseFormModal = dynamic(
  () => import('@/components/ExpenseFormModal').then((m) => ({ default: m.ExpenseFormModal })),
  { ssr: false }
);
const FlightManagerModal = dynamic(
  () => import('@/components/FlightManagerModal').then((m) => ({ default: m.FlightManagerModal })),
  { ssr: false }
);
const TravelerManagerModal = dynamic(
  () => import('@/components/TravelerManagerModal').then((m) => ({ default: m.TravelerManagerModal })),
  { ssr: false }
);
const ExportItineraryModal = dynamic(
  () => import('@/components/ExportItineraryModal').then((m) => ({ default: m.ExportItineraryModal })),
  { ssr: false }
);
const AccountModal = dynamic(
  () => import('@/components/AccountModal').then((m) => ({ default: m.AccountModal })),
  { ssr: false }
);
const TripAssistant = dynamic(() => import('@/components/assistant/TripAssistant'), {
  ssr: false,
});

const DESKTOP_TABS = [
  { id: 'plan', label: '排程', icon: CalendarDays },
  { id: 'transports', label: '交通', icon: PlaneTakeoff },
  { id: 'bookings', label: '预订', icon: CalendarCheck2 },
  { id: 'lists', label: '清单', icon: ListChecks },
  { id: 'costs', label: '费用', icon: Wallet },
] as const;

function HomeLinkIcon({ busy }: { busy: boolean }) {
  const { pending } = useLinkStatus();
  return pending || busy
    ? <Loader2 className="w-4 h-4 animate-spin text-accent" />
    : <Home className="w-4 h-4" />;
}

export function TripShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const ws = useTripWorkspace();
  const { trip, tripsList, currentUser, role, config } = ws;
  const [navPending, startNavTransition] = useTransition();
  const [leaving, setLeaving] = useState(false);

  const tripBase = `/trip/${encodeURIComponent(trip.id)}`;
  const activeTab = useMemo(() => resolveTripTab(pathname), [pathname]);
  const pane = normalizePlanPane(searchParams.get('pane'));
  const mobileTab = resolveMobileTab(activeTab, pane);
  const onTripLinkClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    navigateTripUrl(href);
  };
  const mobileTabClass = (active: boolean) =>
    `flex h-full w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0 text-[10px] font-semibold transition-colors ${
      active
        ? 'bg-accent/12 dark:bg-accent/18 text-accent shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--accent)_18%,transparent)]'
        : 'text-muted hover:text-foreground hover:bg-surface-secondary/70'
    }`;

  const [review, setReview] = useState<{ result: SmartImportResult; images: string[] } | null>(null);
  const { openAssistant } = ws;
  useEffect(() => {
    async function paste(event: ClipboardEvent) {
      const data = event.clipboardData;
      if (!data || event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]') ||
          document.activeElement?.closest('input, textarea, select, [contenteditable]')) return;
      const files = Array.from(data.files).filter(file => file.type.startsWith('image/')).slice(0, 3);
      const text = data.getData('text/plain').trim();
      if (!files.length && text.length < 20) return;
      event.preventDefault();
      try {
        const images = await Promise.all(files.map(file => compressImageForLlm(file)));
        openAssistant({ text: `请从下面的攻略、订单或截图中提取地点、交通和预订：\n${text}`, images, send: false });
      } catch {
        toast.danger('无法读取剪贴板图片，请重新选择');
      }
    }
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, [openAssistant]);

  const assistantBridge = useMemo<AssistantBridge>(
    () => ({
      trip,
      config,
      navigate: (section, dayId) => {
        if (dayId) ws.setSelectedDayId(dayId);
        if (window.matchMedia('(width < 64rem)').matches) ws.closeAssistant();
        navigateTripUrl(tripSectionHref(tripBase, section));
      },
      applyDayPlan: async payloads => {
        await ws.tripActions.handleApplyAiPlan(payloads);
        if (!await ws.flushSave()) throw new Error('行程尚未保存，请处理保存提示');
      },
      saveChecklists: (groups) => {
        ws.updateTrip((prev) => ({ ...prev, checklists: groups }));
      },
      openImport: (result, images) => setReview({ result, images }),
    }),
    [trip, config, ws, router, tripBase]
  );

  async function leaveWorkspace(url: string) {
    if (ws.hasPendingSave()) {
      setLeaving(true);
      const ok = await ws.flushSave();
      setLeaving(false);
      if (!ok) {
        toast.danger('当前行程还有未保存的修改，请先处理顶部的保存提示');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }
    startNavTransition(() => {
      router.push(url);
    });
  }

  const handleSignOut = async () => {
    if (!await ws.flushSave()) return;
    await logoutSession();
    router.replace('/login');
    router.refresh();
  };

  const handleLeaveTrip = async () => {
    if (!await ws.flushSave()) return;
    const res = await leaveTripAction(trip.id);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    toast.success('已退出协作行程');
    router.replace('/');
    router.refresh();
  };

  const tripSwitcher = (
    <Dropdown>
      <Button
        aria-label={`切换行程，当前 ${trip.name}`}
        variant="ghost"
        size="sm"
        className="rounded-xl font-extrabold text-sm max-w-full lg:max-w-[200px] xl:max-w-[260px] gap-1.5 px-2.5"
      >
        <span className="truncate">{trip.name}</span>
        {leaving || navPending
          ? <Loader2 className="w-3.5 h-3.5 shrink-0 text-accent animate-spin" />
          : <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted" />}
      </Button>
      <Dropdown.Popover className="min-w-[220px] z-[1500]">
        <Dropdown.Menu
          aria-label="切换行程"
          onAction={(key) => {
            const id = String(key);
            void leaveWorkspace(id === '__home__' ? '/' : `/trip/${encodeURIComponent(id)}/${activeTab}`);
          }}
        >
          {tripsList.map((item) => (
            <Dropdown.Item key={item.id} id={item.id} textValue={item.name}>
              <span className="truncate font-medium">{item.name}</span>
            </Dropdown.Item>
          ))}
          <Dropdown.Item id="__home__" textValue="全部行程">
            <span className="text-accent font-semibold">返回全部行程</span>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );

  const isAdmin = currentUser.role === 'admin';

  return (
    <div className={`flex flex-col tripmap-ambient-bg ${activeTab === 'plan' ? 'h-dvh overflow-hidden' : 'min-h-dvh'}`}>
      {/* Unified Desktop Header (hidden on < lg) */}
      <header className="hidden lg:flex sticky top-0 z-[1200] h-14 px-4 items-center justify-between gap-3 tripmap-topbar shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/"
            prefetch={true}
            onNavigate={event => {
              if (!ws.hasPendingSave()) return;
              event.preventDefault();
              void leaveWorkspace('/');
            }}
            aria-label="返回首页"
            className="inline-flex items-center justify-center w-8 h-8 rounded-xl hover:bg-surface-secondary text-foreground shrink-0"
          >
            <HomeLinkIcon busy={leaving || navPending} />
          </Link>

          {tripSwitcher}

          {(ws.saving || ws.saveError) && (
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                ws.saveError
                  ? 'bg-danger-soft text-danger-soft-foreground'
                  : 'bg-surface-secondary text-muted'
              }`}
            >
              {ws.saveError ? '保存失败' : '保存中…'}
            </span>
          )}
        </div>

        <nav aria-label="行程视图" className="flex items-center gap-1 bg-surface-secondary/80 p-1 rounded-2xl">
          {DESKTOP_TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            const href = `${tripBase}/${id}`;
            return (
              <a
                key={id}
                href={href}
                onClick={(event) => onTripLinkClick(event, href)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-surface text-foreground shadow-sm'
                    : 'text-muted hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onPress={() => ws.openTravelerModal()}
            className="rounded-xl text-xs font-semibold gap-1 px-2.5"
          >
            <Users className="w-3.5 h-3.5" />
            <span>成员</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onPress={() => ws.openExportModal()}
            className="rounded-xl text-xs font-semibold gap-1 px-2.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>分享/导出</span>
          </Button>
          <Button
            type="button"
            variant={ws.assistantOpen ? 'primary' : 'outline'}
            size="sm"
            aria-label="AI 助手"
            aria-expanded={ws.assistantOpen}
            onPress={() => ws.assistantOpen ? ws.closeAssistant() : ws.openAssistant()}
            className="rounded-xl text-xs font-semibold gap-1 px-2.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{ws.assistantRunning ? '规划中…' : 'AI 助手'}</span>
          </Button>
          <ThemeToggle variant="icon" />
          <button
            type="button"
            onClick={() => ws.openAccountModal('profile')}
            aria-label="账号设置"
            className="rounded-full ml-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <PersonAvatar name={currentUser.displayName} src={currentUser.avatarUrl} className="w-8 h-8 text-xs" />
          </button>
        </div>
      </header>

      {/* Unified Mobile Header (hidden on lg+) */}
      <header className="flex lg:hidden sticky top-0 z-[1200] h-13 px-3 items-center justify-between gap-2 tripmap-topbar shrink-0">
        <Link
          href="/"
          prefetch={true}
          onNavigate={event => {
            if (!ws.hasPendingSave()) return;
            event.preventDefault();
            void leaveWorkspace('/');
          }}
          aria-label="返回首页"
          className="inline-flex items-center justify-center w-8 h-8 rounded-xl text-foreground shrink-0"
        >
          <HomeLinkIcon busy={leaving || navPending} />
        </Link>
        <div className="min-w-0 flex-1 text-center">
          {tripSwitcher}
          {(ws.saving || ws.saveError) && (
            <div className="text-[10px] text-muted">
              {ws.saveError ? '保存失败，请重试' : '正在保存…'}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => ws.openAssistant()}
            aria-label="AI 助手"
            className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-accent bg-accent-soft"
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => ws.openAccountModal('profile')}
            aria-label="账号设置"
            className="rounded-full"
          >
            <PersonAvatar name={currentUser.displayName} src={currentUser.avatarUrl} className="w-7 h-7 text-[11px]" />
          </button>
        </div>
      </header>

      {/* Save Conflict Banner */}
      {ws.saveError && (
        <div
          role="alert"
          className="mx-3 md:mx-4 mt-2 rounded-2xl bg-danger-soft border border-danger/25 px-3.5 py-2 text-xs text-danger-soft-foreground flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            {ws.saveError}
            {ws.conflict ? '（已暂停自动覆盖，请刷新页面核对最新版本）' : ''}
          </span>
          <div className="flex items-center gap-2">
            {ws.conflict ? (
              <button
                type="button"
                onClick={() => {
                  downloadTripJson(trip);
                  window.location.reload();
                }}
                className="font-semibold underline"
              >
                备份草稿并刷新
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void ws.flushSave()}
                className="font-semibold underline"
              >
                重试保存
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main
        className={`flex-1 min-h-0 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] lg:pb-0 flex flex-col transition-[padding-right] duration-200 ${
          ws.assistantOpen && activeTab !== 'plan' ? 'lg:pr-[400px]' : ''
        }`}
      >
        {activeTab === 'plan' && <PlanWorkspaceIsland />}
        {activeTab === 'transports' && <TransportsIsland />}
        {activeTab === 'bookings' && <BookingsIsland />}
        {activeTab === 'lists' && <ListsIsland />}
        {activeTab === 'costs' && <CostsIsland />}
        {children}
      </main>

      {/* Bottom navigation for single-pane layouts */}
      <nav
        aria-label="移动端导航"
        className="lg:hidden fixed bottom-0 inset-x-0 z-[1200] h-[calc(4rem+env(safe-area-inset-bottom,0px))] px-2 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom,0px))] border-t border-hairline/80 bg-background/90 backdrop-blur-md grid grid-cols-5 items-center gap-1"
      >
        <a
          href={`${tripBase}/plan`}
          onClick={(event) => onTripLinkClick(event, `${tripBase}/plan`)}
          aria-current={mobileTab === 'schedule' ? 'page' : undefined}
          className={mobileTabClass(mobileTab === 'schedule')}
        >
          <CalendarDays className="w-5 h-5" />
          日程
        </a>
        <a
          href={`${tripBase}/plan?pane=map`}
          onClick={(event) => onTripLinkClick(event, `${tripBase}/plan?pane=map`)}
          aria-current={mobileTab === 'map' ? 'page' : undefined}
          className={mobileTabClass(mobileTab === 'map')}
        >
          <MapIcon className="w-5 h-5" />
          地图
        </a>
        <a
          href={`${tripBase}/plan?pane=pool`}
          onClick={(event) => onTripLinkClick(event, `${tripBase}/plan?pane=pool`)}
          aria-current={mobileTab === 'pool' ? 'page' : undefined}
          className={mobileTabClass(mobileTab === 'pool')}
        >
          <Compass className="w-5 h-5" />
          候选
        </a>
        <a
          href={`${tripBase}/costs`}
          onClick={(event) => onTripLinkClick(event, `${tripBase}/costs`)}
          aria-current={mobileTab === 'costs' ? 'page' : undefined}
          className={mobileTabClass(mobileTab === 'costs')}
        >
          <Wallet className="w-5 h-5" />
          费用
        </a>
        <Dropdown>
          <Dropdown.Trigger
            aria-current={mobileTab === 'more' ? 'page' : undefined}
            className={mobileTabClass(mobileTab === 'more')}
          >
            <Ellipsis className="w-5 h-5" />
            <span>更多</span>
          </Dropdown.Trigger>
          <Dropdown.Popover placement="top end" className="min-w-[160px] z-[1500]">
            <Dropdown.Menu
              aria-label="更多功能"
              onAction={(key) => {
                const k = String(key);
                if (k === 'travelers') ws.openTravelerModal();
                else if (k === 'export') ws.openExportModal();
                else navigateTripUrl(`${tripBase}/${k}`);
              }}
            >
              <Dropdown.Item id="transports" textValue="交通">
                <span className={activeTab === 'transports' ? 'text-accent font-semibold' : undefined}>交通</span>
              </Dropdown.Item>
              <Dropdown.Item id="bookings" textValue="预订与酒店">
                <span className={activeTab === 'bookings' ? 'text-accent font-semibold' : undefined}>预订与酒店</span>
              </Dropdown.Item>
              <Dropdown.Item id="lists" textValue="行前清单">
                <span className={activeTab === 'lists' ? 'text-accent font-semibold' : undefined}>行前清单</span>
              </Dropdown.Item>
              <Dropdown.Item id="travelers" textValue="成员与协作">成员与协作</Dropdown.Item>
              <Dropdown.Item id="export" textValue="分享与导出">分享与导出</Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </nav>

      {/* Lazy Shared Modals */}
      {ws.editingPlaceState && (
        <PlaceDetailModal
          isOpen
          place={ws.editingPlaceState.place}
          isNew={ws.editingPlaceState.isNew}
          onClose={ws.closePlaceModal}
          onSave={ws.tripActions.handleSavePlaceModal}
          onDelete={ws.tripActions.handleDeletePlace}
        />
      )}

      {ws.expenseModalState && (
        <ExpenseFormModal
          isOpen
          exchange={trip.exchange}
          expense={ws.expenseModalState.expense}
          prefill={ws.expenseModalState.prefill ?? null}
          days={trip.days}
          places={trip.places}
          travelers={trip.travelers}
          currentUserId={currentUser.id}
          llmConfigured={Boolean(config.llmApiKeyConfigured)}
          jevConfigured={Boolean(config.jevApiKeyConfigured)}
          jevImagesEnabled={Boolean(config.jevApiKeyConfigured && config.jevEnableImages)}
          onClose={ws.closeExpenseModal}
          onCommit={async (expense) => {
            const ok = await ws.saveExpense(ws.expenseModalState?.expense ?? null, expense);
            if (!ok) throw new Error('账目未保存，请核对行程后重试');
          }}
        />
      )}

      {ws.showFlightModal && (
        <FlightManagerModal
          isOpen
          trip={trip}
          config={config}
          onClose={ws.closeFlightModal}
          onSaveTripFlightData={(patch) => {
            ws.updateTrip((prev) => ({ ...prev, ...patch }));
          }}
          onSyncAirportToItinerary={ws.tripActions.handleSyncAirportToItinerary}
          onOpenServiceConfig={isAdmin ? () => ws.openAccountModal('admin') : undefined}
        />
      )}

      {ws.showTravelerModal && (
        <TravelerManagerModal
          isOpen
          trip={trip}
          tripRole={role}
          currentUser={currentUser}
          onClose={ws.closeTravelerModal}
          onSave={(travelers, count) => {
            ws.updateTrip((prev) => ({
              ...prev,
              travelers,
              travelersCount: Math.max(1, count),
            }));
          }}
          onFlushTravelers={async (travelers, count) => {
            ws.updateTrip(prev => ({ ...prev, travelers, travelersCount: Math.max(1, count) }));
            return ws.flushSave();
          }}
          onRemoteTripUpdated={ws.acceptRemote}
          onLeaveTrip={role !== 'owner' ? handleLeaveTrip : undefined}
        />
      )}

      {ws.showExportModal && (
        <ExportItineraryModal
          isOpen
          trip={trip}
          existingTripIds={new Set(tripsList.map((t) => t.id))}
          shareActive={ws.isShared}
          jevConfigured={Boolean(config.jevApiKeyConfigured)}
          onShareActiveChange={(_id, active) => ws.setIsShared(active)}
          onClose={ws.closeExportModal}
          onImportTripJson={async imported => {
            if (!await ws.flushSave()) throw new Error('请先处理当前行程的保存问题');
            const result = await importTripsAction(imported);
            if (!result.ok) throw new Error(result.message);
            toast.success(`已导入 ${result.tripIds.length} 个行程`);
            router.push(`/trip/${encodeURIComponent(result.tripIds[0])}/plan`);
          }}
        />
      )}

      {ws.showAccountModal && (
        <AccountModal
          user={currentUser}
          oauthProviders={ws.oauthProviders}
          initialTab={ws.accountModalTab}
          onClose={ws.closeAccountModal}
          onUserUpdated={ws.setCurrentUser}
          hasUnsavedChanges={async () => !(await ws.flushSave())}
          onLogout={handleSignOut}
          serviceConfig={
            isAdmin ? { config, onSave: ws.saveConfig } : undefined
          }
        />
      )}

      {review && (
        <BatchImportModal
          {...review}
          cities={ws.weather.tripCities}
          config={config}
          days={trip.days}
          onClose={() => setReview(null)}
          onImportPlaces={ws.tripActions.handleBatchImportPlaces}
          onImportTransports={legs => ws.updateTrip(prev => ({
            ...prev, extraTransports: [...(prev.extraTransports ?? []), ...legs],
          }))}
          onImportBookings={items => ws.updateTrip(prev => ({
            ...prev, bookings: [...(prev.bookings ?? []), ...items],
          }))}
        />
      )}

      {ws.assistantMounted && (
        <div
          hidden={!ws.assistantOpen}
          className="fixed inset-y-0 right-0 z-[1300] w-full bg-surface max-lg:pt-[env(safe-area-inset-top,0px)] lg:top-14 lg:w-[400px] lg:border-l lg:border-separator lg:shadow-xl"
        >
          <TripAssistant
            key={`${currentUser.id}:${trip.id}`}
            bridge={assistantBridge}
            section={activeTab === 'plan' && (pane === 'pool' || pane === 'map') ? pane
              : activeTab === 'bookings' && searchParams.get('view') === 'hotels' ? 'hotels'
              : activeTab}
            focusedDayId={ws.selectedDayId ?? 'all'}
            weatherByDate={ws.weather.weatherByDate}
            offline={false}
            request={ws.assistantRequest}
            onRequestHandled={ws.clearAssistantRequest}
            onRunningChange={ws.setAssistantRunning}
            onSavePrefs={async (prefs) => {
              await ws.saveConfig({ ...config, planPrefs: prefs });
            }}
            onOpenLlmSettings={isAdmin ? () => ws.openAccountModal('admin') : undefined}
            onClose={ws.closeAssistant}
          />
        </div>
      )}
    </div>
  );
}
