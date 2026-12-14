import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CalendarClock,
  Power,
  Settings,
  Zap,
} from 'lucide-react';
import { DashboardTab } from './components/DashboardTab';
import { GuardTab } from './components/GuardTab';
import { ScheduleTab } from './components/ScheduleTab';
import { SettingsTab } from './components/SettingsTab';
import { UI_COPY, type AppTheme } from './core/i18n';
import type { BreakdownGranularity } from './core/powerAnalytics';
import type { DashboardSnapshot, TabId } from './types';

const THEME_STORAGE_KEY = 'tuya_plug_theme';

const NAV_DEFS: Array<{ id: TabId; icon: typeof BarChart3 }> = [
  { id: 'dashboard', icon: BarChart3 },
  { id: 'schedule', icon: CalendarClock },
  { id: 'guard', icon: Activity },
  { id: 'settings', icon: Settings },
];

function buildQuery(range: number, endTs: number | null, granularity: BreakdownGranularity): string {
  const params = new URLSearchParams();
  params.set('range', String(range));
  params.set('granularity', granularity);
  if (endTs !== null) {
    params.set('end', String(endTs));
  }
  return params.toString();
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [rangeSeconds, setRangeSeconds] = useState(86400);
  const [endTs, setEndTs] = useState<number | null>(null);
  const [granularity, setGranularity] = useState<BreakdownGranularity>('day');
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [theme, setTheme] = useState<AppTheme>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(THEME_STORAGE_KEY) === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });

  const lang = snapshot?.settings.language || 'en';
  const copy = UI_COPY[lang];
  const effectiveTheme: AppTheme = snapshot?.settings.theme ?? theme;

  useEffect(() => {
    if (snapshot?.settings.theme) {
      setTheme(snapshot.settings.theme);
    }
  }, [snapshot?.settings.theme]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', effectiveTheme === 'dark');
    document.documentElement.style.colorScheme = effectiveTheme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, effectiveTheme);
    } catch {
      // ignore storage access errors
    }
  }, [effectiveTheme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = copy.pageTitle;
  }, [lang, copy.pageTitle]);

  const fetchSnapshot = useCallback(
    async (range = rangeSeconds, end = endTs, gran = granularity) => {
      try {
        const res = await fetch(`/api/snapshot?${buildQuery(range, end, gran)}`);
        if (!res.ok) return;
        const data = (await res.json()) as DashboardSnapshot;
        setSnapshot(data);
      } catch {
        // ignore transient network errors on background poll
      } finally {
        setLoading(false);
      }
    },
    [rangeSeconds, endTs, granularity]
  );

  useEffect(() => {
    void fetchSnapshot(rangeSeconds, endTs, granularity);

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource(`/api/events?${buildQuery(rangeSeconds, endTs, granularity)}`);
      es.addEventListener('snapshot', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent<string>).data) as DashboardSnapshot;
          setSnapshot(data);
          setLoading(false);
        } catch {
          // ignore malformed event payload
        }
      });
    }

    // Gentle fallback poll in case SSE is buffered by a proxy
    const timer = setInterval(() => {
      void fetchSnapshot(rangeSeconds, endTs, granularity);
    }, 8000);

    return () => {
      es?.close();
      clearInterval(timer);
    };
  }, [fetchSnapshot, rangeSeconds, endTs, granularity]);

  const handleRangeChange = (seconds: number) => {
    setRangeSeconds(seconds);
    if (seconds <= 86400 && granularity === 'month') {
      setGranularity('hour');
    } else if (seconds >= 7 * 86400 && granularity === 'hour') {
      setGranularity('day');
    }
  };

  const handleStepWindow = (direction: -1 | 1) => {
    const nowSec = Math.floor(Date.now() / 1000);
    if (direction === -1) {
      const currentEnd = endTs ?? snapshot?.window.endTs ?? nowSec;
      const nextEnd = Math.max(rangeSeconds, currentEnd - rangeSeconds);
      setEndTs(nextEnd);
    } else {
      if (endTs === null) return;
      const nextEnd = endTs + rangeSeconds;
      if (nextEnd >= nowSec - 30) {
        setEndTs(null);
      } else {
        setEndTs(nextEnd);
      }
    }
  };

  const handleJumpToDate = (dateStr: string) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return;
    const endOfDay = Math.floor(new Date(y, m - 1, d, 23, 59, 59).getTime() / 1000);
    const nowSec = Math.floor(Date.now() / 1000);
    if (endOfDay >= nowSec - 30) {
      setEndTs(null);
    } else {
      setEndTs(endOfDay);
    }
  };

  const handleResetLive = () => {
    setEndTs(null);
  };

  const handleSelectPeriod = (rowStartTs: number, rowEndTs: number) => {
    const span = Math.max(3600, rowEndTs - rowStartTs + 1);
    const nowSec = Math.floor(Date.now() / 1000);
    setRangeSeconds(span);
    setEndTs(rowEndTs >= nowSec - 15 ? null : rowEndTs);
  };

  const handleTogglePlug = async () => {
    if (!snapshot || !snapshot.status.online) return;
    const target = !snapshot.status.switch_1;
    setToggling(true);
    try {
      const res = await fetch(`/api/plug/toggle?${buildQuery(rangeSeconds, endTs, granularity)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ turn_on: target }),
      });
      const data = (await res.json()) as { success?: boolean };
      if (data.success) {
        await fetchSnapshot(rangeSeconds, endTs, granularity);
      }
    } finally {
      setToggling(false);
    }
  };

  const handleSaveSettings = async (patch: Record<string, unknown>) => {
    if (patch.theme === 'light' || patch.theme === 'dark') {
      setTheme(patch.theme);
    }
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    await fetchSnapshot(rangeSeconds, endTs, granularity);
  };

  const handleRefreshTimers = async () => {
    await fetch('/api/timers?force=1');
    await fetchSnapshot(rangeSeconds, endTs, granularity);
  };

  const handleAddTimer = async (payload: {
    alias_name: string;
    time: string;
    loops: string;
    turn_on: boolean;
  }) => {
    const res = await fetch('/api/timers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { success: boolean; error?: string };
    await fetchSnapshot(rangeSeconds, endTs, granularity);
    return data;
  };

  const handleDeleteTimer = async (id: string) => {
    const res = await fetch(`/api/timers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = (await res.json()) as { success: boolean; error?: string };
    await fetchSnapshot(rangeSeconds, endTs, granularity);
    return data;
  };

  const handleTestTelegram = async (token: string, chatId: string) => {
    const res = await fetch('/api/telegram/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ telegram_token: token, telegram_chat_id: chatId }),
    });
    return (await res.json()) as { ok: boolean; error?: string };
  };

  const handleScanNow = async () => {
    await fetch('/api/guard/scan-now', { method: 'POST' });
    await fetchSnapshot(rangeSeconds, endTs, granularity);
  };

  const handleClearLogs = async () => {
    await fetch('/api/guard/clear-logs', { method: 'POST' });
    await fetchSnapshot(rangeSeconds, endTs, granularity);
  };

  const handleClearHistory = async () => {
    await fetch('/api/history/clear', { method: 'POST' });
    setEndTs(null);
    await fetchSnapshot(rangeSeconds, null, granularity);
  };

  const handleUploadBackground = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch('/api/background/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      snapshot?: DashboardSnapshot;
    };
    if (data.snapshot) {
      setSnapshot(data.snapshot);
    } else {
      await fetchSnapshot(rangeSeconds, endTs, granularity);
    }
    return { ok: Boolean(res.ok && data.success), error: data.error };
  };

  const handleDeleteBackground = async (filename: string): Promise<boolean> => {
    const res = await fetch(`/api/background/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    });
    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      snapshot?: DashboardSnapshot;
    };
    if (data.snapshot) {
      setSnapshot(data.snapshot);
    } else {
      await fetchSnapshot(rangeSeconds, endTs, granularity);
    }
    return Boolean(res.ok && data.success);
  };

  const navItems = NAV_DEFS.map((item) => ({
    ...item,
    label: copy.nav[item.id],
  }));

  const currentNav = navItems.find((n) => n.id === activeTab) || navItems[0];
  const isOnline = snapshot?.status.online ?? false;
  const isOn = snapshot?.status.switch_1 === true;
  const hasActiveWatch = Boolean(snapshot?.guard.activeWatch);
  const backgroundUrl = snapshot?.settings.background_url || null;
  const bgFit = snapshot?.settings.background_fit || 'cover';
  const bgPos = snapshot?.settings.background_position || 'center';
  const scrimAlpha = Math.min(0.99, Math.max(0, (snapshot?.settings.background_opacity ?? 82) / 100));
  const scrimColor =
    effectiveTheme === 'dark'
      ? `rgba(11, 15, 23, ${scrimAlpha})`
      : `rgba(241, 245, 249, ${scrimAlpha})`;
  const shellSurface = backgroundUrl
    ? 'border-slate-200/80 bg-white/88 shadow-xs backdrop-blur-md dark:border-slate-800/90 dark:bg-[#111827]/88 dark:shadow-none'
    : 'border-slate-200/90 bg-white shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none';

  return (
    <div
      className={`relative min-h-screen text-slate-900 dark:text-slate-100 ${
        backgroundUrl ? 'bg-transparent' : 'bg-slate-100 dark:bg-[#0B0F17]'
      }`}
    >
      {backgroundUrl && (
        <>
          <div
            className="pointer-events-none fixed inset-0 -z-30 bg-slate-100 dark:bg-[#0B0F17]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed inset-0 -z-20"
            style={{
              backgroundImage: `url("${backgroundUrl}")`,
              backgroundPosition: bgPos,
              backgroundSize: bgFit === 'repeat' ? 'auto' : bgFit,
              backgroundRepeat: bgFit === 'repeat' ? 'repeat' : 'no-repeat',
            }}
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed inset-0 -z-10"
            style={{ backgroundColor: scrimColor }}
            aria-hidden="true"
          />
        </>
      )}

      <div className="mx-auto flex min-h-screen w-full max-w-[1160px] flex-col px-3.5 py-3.5 sm:px-6 sm:py-5">
        {/* Unified Top Header */}
        <header className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 sm:px-5 ${shellSurface}`}>
          <div className="flex min-w-0 items-center gap-2.5">
            <Zap className="h-5 w-5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap sm:text-lg">
              Tuya Plug Monitor
            </span>
            <span className="hidden text-slate-300 dark:text-slate-600 sm:inline" aria-hidden="true">
              /
            </span>
            <h1 className="hidden truncate font-display text-sm font-medium text-slate-600 dark:text-slate-300 sm:block sm:text-base">
              {currentNav.label}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-4">
            <div className="hidden items-center gap-2 text-xs text-slate-600 dark:text-slate-400 md:flex whitespace-nowrap">
              <span>{isOnline ? (isOn ? copy.topbar.onlineOn : copy.topbar.onlineOff) : copy.topbar.offline}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {isOnline && snapshot ? `${snapshot.status.cur_power.toFixed(1)} ${copy.topbar.powerUnit}` : '—'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleTogglePlug()}
              disabled={!snapshot || !isOnline || toggling}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isOn
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
              }`}
            >
              <Power className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isOn ? copy.topbar.turnOff : copy.topbar.turnOn}</span>
            </button>
          </div>
        </header>

        {/* Mobile Nav */}
        <nav
          className={`mt-3 grid grid-cols-4 gap-1 rounded-xl border p-1.5 md:hidden ${shellSurface}`}
          aria-label={copy.nav.ariaMobile}
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`truncate rounded-lg px-1.5 py-2 text-center text-xs font-medium transition-colors ${
                  active
                    ? 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Workspace Row: Compact Sticky Sidebar + Main Content */}
        <div className="mt-4 flex flex-1 flex-col gap-5 md:mt-5 md:flex-row md:items-start">
          <aside className={`hidden w-52 shrink-0 flex-col rounded-xl border p-2.5 md:sticky md:top-5 md:flex ${shellSurface}`}>
            <nav className="space-y-1" aria-label={copy.nav.ariaDesktop}>
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                      active
                        ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 whitespace-nowrap">
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'guard' && hasActiveWatch && (
                      <span className="font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        {copy.nav.watchBadge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-2.5 border-t border-slate-200/80 px-3 pt-2.5 pb-1 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
              {snapshot?.tuyaReady ? copy.nav.tuyaConnected : copy.nav.tuyaRequired}
            </div>
          </aside>

          {/* Content Viewport */}
          <main className="min-w-0 flex-1 pb-6">
            {loading || !snapshot ? (
              <div className="space-y-4">
                <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
                  <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
                </div>
                <div className="h-80 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-900" />
              </div>
            ) : (
              <>
                {activeTab === 'dashboard' && (
                  <DashboardTab
                    snapshot={snapshot}
                    rangeSeconds={rangeSeconds}
                    granularity={granularity}
                    onRangeChange={handleRangeChange}
                    onStepWindow={handleStepWindow}
                    onJumpToDate={handleJumpToDate}
                    onResetLive={handleResetLive}
                    onGranularityChange={setGranularity}
                    onSelectPeriod={handleSelectPeriod}
                    onTogglePlug={() => void handleTogglePlug()}
                    toggling={toggling}
                    onNavigate={setActiveTab}
                  />
                )}
                {activeTab === 'schedule' && (
                  <ScheduleTab
                    timers={snapshot.timers}
                    catchupEnabled={snapshot.settings.catchup_enabled}
                    verificationDelayMinutes={snapshot.settings.verification_delay_minutes}
                    language={lang}
                    onRefreshTimers={handleRefreshTimers}
                    onAddTimer={handleAddTimer}
                    onDeleteTimer={handleDeleteTimer}
                    onToggleCatchup={(enabled) => handleSaveSettings({ catchup_enabled: enabled })}
                    onSaveDelay={(minutes) => handleSaveSettings({ verification_delay_minutes: minutes })}
                  />
                )}
                {activeTab === 'guard' && (
                  <GuardTab
                    snapshot={snapshot}
                    onScanNow={handleScanNow}
                    onClearLogs={handleClearLogs}
                  />
                )}
                {activeTab === 'settings' && (
                  <SettingsTab
                    settings={snapshot.settings}
                    tuyaReady={snapshot.tuyaReady}
                    onSave={handleSaveSettings}
                    onTestTelegram={handleTestTelegram}
                    onClearHistory={handleClearHistory}
                    onRescanBackgrounds={() => fetchSnapshot(rangeSeconds, endTs, granularity)}
                    onUploadBackground={handleUploadBackground}
                    onDeleteBackground={handleDeleteBackground}
                  />
                )}
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
