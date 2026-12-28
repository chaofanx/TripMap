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
  Map as MapIcon,
  PlaneTakeoff,
  Share2,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { mutateTravelersAction } from '@/actions/workspace';
import { leaveTripAction } from '@/actions/trips';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { logoutSession } from '@/services/authService';
import type { AssistantBridge } from '@/components/assistant/bridge';
import type { PlaceItem, TripPlan } from '@/types/trip';
import { useTripWorkspace } from './TripWorkspaceContext';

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

export function TripShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const ws = useTripWorkspace();
  const { trip, tripsList, currentUser, role, config } = ws;

  const tripBase = `/trip/${encodeURIComponent(trip.id)}`;
  const routeTab = useMemo(() => {
    const seg = pathname.split('/').filter(Boolean)[2] || 'plan';
    return seg === 'hotels' ? 'bookings' : seg;
  }, [pathname]);
  const [pendingNav, setPendingNav] = useState<{ from: string; tab: string } | null>(null);
  const activeTab = pendingNav && pendingNav.from === pathname ? pendingNav.tab : routeTab;
  const pane = searchParams.get('pane') || 'schedule';

  const assistantBridge = useMemo<AssistantBridge>(
    () => ({
      trip,
      config,
      navigate: (section, dayId) => {
        if (dayId) ws.setSelectedDayId(dayId);
        router.push(`${tripBase}/${section}`);
      },
      applyDayPlan: async () => {
        toast.info('请在排程页查看并应用 AI 规划方案');
      },
      saveChecklists: (groups) => {
        ws.updateTrip((prev) => ({ ...prev, checklists: groups }));
      },
      openImport: () => {
        router.push(`${tripBase}/plan`);
      },
    }),
    [trip, config, ws, router, tripBase]
  );

  const handleSavePlace = (savedPlace: PlaceItem, addToDayId?: string | null) => {
    ws.updateTrip((prev) => {
      const exists = prev.places.some((p) => p.id === savedPlace.id);
      const places = exists
        ? prev.places.map((p) => (p.id === savedPlace.id ? savedPlace : p))
        : [...prev.places, savedPlace];
      const days =
        addToDayId && !exists
          ? prev.days.map((d) =>
              d.id === addToDayId
                ? {
                    ...d,
                    stops: [
                      ...d.stops,
                      { id: `stop_${Date.now()}`, placeId: savedPlace.id },
                    ],
                  }
                : d
            )
          : prev.days;
      return { ...prev, places, days };
    });
    ws.closePlaceModal();
  };

  const handleDeletePlace = (placeId: string) => {
    ws.updateTrip((prev) => ({
      ...prev,
      places: prev.places.filter((p) => p.id !== placeId),
      days: prev.days.map((d) => ({
        ...d,
        stops: d.stops.filter((s) => s.placeId !== placeId),
        stayHotelId: d.stayHotelId === placeId ? null : d.stayHotelId,
      })),
    }));
    if (ws.selectedPlaceId === placeId) ws.setSelectedPlaceId(null);
    ws.closePlaceModal();
  };

  const handleSignOut = async () => {
    await logoutSession();
    router.replace('/login');
    router.refresh();
  };

  const handleLeaveTrip = async () => {
    const res = await leaveTripAction(trip.id);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    toast.success('已退出协作行程');
    router.replace('/');
    router.refresh();
  };

  const isAdmin = currentUser.role === 'admin';

  return (
    <div className="min-h-dvh flex flex-col tripmap-ambient-bg">
      {/* Unified Desktop Header (hidden on < md) */}
      <header className="hidden md:flex sticky top-0 z-30 h-14 px-4 items-center justify-between gap-3 border-b border-hairline/80 bg-background/85 backdrop-blur-md shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/"
            aria-label="返回首页"
            className="inline-flex items-center justify-center w-8 h-8 rounded-xl hover:bg-surface-secondary text-foreground shrink-0"
          >
            <Home className="w-4 h-4" />
          </Link>

          <Dropdown>
            <Button
              variant="ghost"
              size="sm"
              className="rounded-xl font-extrabold text-sm max-w-[200px] lg:max-w-[260px] gap-1.5 px-2.5"
            >
              <span className="truncate">{trip.name}</span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0 text-muted" />
            </Button>
            <Dropdown.Popover className="min-w-[220px]">
              <Dropdown.Menu
                aria-label="切换行程"
                onAction={(key) => {
                  const id = String(key);
                  if (id === '__home__') router.push('/');
                  else router.push(`/trip/${encodeURIComponent(id)}/${activeTab}`);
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
            return (
              <Link
                key={id}
                href={`${tripBase}/${id}`}
                onClick={() => {
                  if (id !== routeTab) setPendingNav({ from: pathname, tab: id });
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-surface text-foreground shadow-sm'
                    : 'text-muted hover:text-foreground'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </Link>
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
            <span className="hidden lg:inline">成员</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onPress={() => ws.openExportModal()}
            className="rounded-xl text-xs font-semibold gap-1 px-2.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">分享/导出</span>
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
            <span className="hidden lg:inline">{ws.assistantRunning ? '规划中…' : 'AI 助手'}</span>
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

      {/* Unified Mobile Header (hidden on md+) */}
      <header className="flex md:hidden sticky top-0 z-30 h-13 px-3 items-center justify-between gap-2 border-b border-hairline/80 bg-background/85 backdrop-blur-md shrink-0">
        <Link
          href="/"
          aria-label="返回首页"
          className="inline-flex items-center justify-center w-8 h-8 rounded-xl text-foreground shrink-0"
        >
          <Home className="w-4 h-4" />
        </Link>
        <div className="min-w-0 flex-1 text-center">
          <div className="text-sm font-extrabold text-foreground truncate">{trip.name}</div>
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
                onClick={() => window.location.reload()}
                className="font-semibold underline"
              >
                刷新页面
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
      <main className="flex-1 min-h-0 pb-16 md:pb-0 flex flex-col">
        {children}
      </main>

      {/* Unified Mobile Bottom Navigation (hidden on md+) */}
      <nav
        aria-label="移动端导航"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-16 pb-[env(safe-area-inset-bottom)] border-t border-hairline/80 bg-background/90 backdrop-blur-md grid grid-cols-5 items-center px-1"
      >
        <Link
          href={`${tripBase}/plan`}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            activeTab === 'plan' && pane === 'schedule' ? 'text-accent' : 'text-muted'
          }`}
        >
          <CalendarDays className="w-5 h-5" />
          日程
        </Link>
        <Link
          href={`${tripBase}/plan?pane=map`}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            activeTab === 'plan' && pane === 'map' ? 'text-accent' : 'text-muted'
          }`}
        >
          <MapIcon className="w-5 h-5" />
          地图
        </Link>
        <Link
          href={`${tripBase}/plan?pane=pool`}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            activeTab === 'plan' && pane === 'pool' ? 'text-accent' : 'text-muted'
          }`}
        >
          <Compass className="w-5 h-5" />
          候选
        </Link>
        <Link
          href={`${tripBase}/costs`}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
            activeTab === 'costs' ? 'text-accent' : 'text-muted'
          }`}
        >
          <Wallet className="w-5 h-5" />
          费用
        </Link>
        <Dropdown>
          <Button
            variant="ghost"
            className="flex flex-col items-center justify-center gap-0.5 h-full w-full min-w-0 px-0 text-[10px] font-semibold text-muted"
          >
            <Ellipsis className="w-5 h-5" />
            <span>更多</span>
          </Button>
          <Dropdown.Popover placement="top end" className="min-w-[160px]">
            <Dropdown.Menu
              aria-label="更多功能"
              onAction={(key) => {
                const k = String(key);
                if (k === 'travelers') ws.openTravelerModal();
                else if (k === 'export') ws.openExportModal();
                else router.push(`${tripBase}/${k}`);
              }}
            >
              <Dropdown.Item id="transports" textValue="交通">交通</Dropdown.Item>
              <Dropdown.Item id="bookings" textValue="预订与酒店">预订与酒店</Dropdown.Item>
              <Dropdown.Item id="lists" textValue="行前清单">行前清单</Dropdown.Item>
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
          onSave={(updated) => handleSavePlace(updated, ws.editingPlaceState?.isNew ? ws.selectedDayId || trip.days[0]?.id || null : null)}
          onDelete={handleDeletePlace}
        />
      )}

      {ws.expenseModalState && (
        <ExpenseFormModal
          isOpen
          expense={ws.expenseModalState.expense}
          prefill={ws.expenseModalState.prefill ?? null}
          days={trip.days}
          places={trip.places}
          travelers={trip.travelers}
          currentUserId={currentUser.id}
          llmConfigured={Boolean(config.llmApiKeyConfigured)}
          onClose={ws.closeExpenseModal}
          onCommit={async (expense) => {
            const ok = await ws.saveExpense(ws.expenseModalState?.expense ?? null, expense);
            if (ok) ws.closeExpenseModal();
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
            ws.closeFlightModal();
          }}
          onSyncAirportToItinerary={() => {}}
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
            const res = await mutateTravelersAction(trip.id, travelers, count);
            if (!res.ok) {
              toast.danger(res.message);
              return false;
            }
            ws.setTripLocal(
              { ...trip, travelers, travelersCount: Math.max(1, count) },
              res.version
            );
            return true;
          }}
          onRemoteTripUpdated={(nextTrip, nextVer) => ws.setTripLocal(nextTrip, nextVer)}
          onLeaveTrip={role !== 'owner' ? handleLeaveTrip : undefined}
        />
      )}

      {ws.showExportModal && (
        <ExportItineraryModal
          isOpen
          trip={trip}
          existingTripIds={new Set(tripsList.map((t) => t.id))}
          shareActive={ws.isShared}
          onShareActiveChange={(_id, active) => ws.setIsShared(active)}
          onClose={ws.closeExportModal}
          onImportTripJson={() => {
            router.push('/');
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

      {ws.assistantMounted && (
        <div
          hidden={!ws.assistantOpen}
          className="fixed inset-y-0 right-0 z-[1300] w-full bg-surface max-md:pt-[env(safe-area-inset-top,0px)] md:top-14 md:w-[400px] md:border-l md:border-separator md:shadow-xl"
        >
          <TripAssistant
            key={`${currentUser.id}:${trip.id}`}
            bridge={assistantBridge}
            section={activeTab as 'plan' | 'transports' | 'bookings' | 'lists' | 'costs'}
            focusedDayId={ws.selectedDayId || trip.days[0]?.id || ''}
            weatherByDate={{}}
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
