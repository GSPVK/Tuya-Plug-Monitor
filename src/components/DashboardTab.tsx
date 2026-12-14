import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Power,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { UI_COPY } from '../core/i18n';
import type { BreakdownGranularity } from '../core/powerAnalytics';
import type { DashboardSnapshot, TabId } from '../types';
import { PowerChart } from './PowerChart';

interface DashboardTabProps {
  snapshot: DashboardSnapshot;
  rangeSeconds: number;
  granularity: BreakdownGranularity;
  onRangeChange: (seconds: number) => void;
  onStepWindow: (direction: -1 | 1) => void;
  onJumpToDate: (dateStr: string) => void;
  onResetLive: () => void;
  onGranularityChange: (g: BreakdownGranularity) => void;
  onSelectPeriod: (startTs: number, endTs: number) => void;
  onTogglePlug: () => void;
  toggling: boolean;
  onNavigate: (tab: TabId) => void;
}

const RANGE_SECONDS = [3600, 21600, 86400, 604800, 2592000] as const;
const GRANULARITY_IDS: BreakdownGranularity[] = ['hour', 'day', 'week', 'month'];

function formatMoney(amount: number, currency: string, locale: string): string {
  return `${amount.toLocaleString(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function formatDuration(totalSec: number, hUnit: string, mUnit: string): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${h}${hUnit} ${String(m).padStart(2, '0')}${mUnit}`;
}

function formatWindowSpan(startTs: number, endTs: number): string {
  const fmt = (ts: number) => {
    const d = new Date(ts * 1000);
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${dd}.${mo} ${hh}:${mm}`;
  };
  return `${fmt(startTs)} — ${fmt(endTs)}`;
}

function toLocalDateInputValue(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function DashboardTab({
  snapshot,
  rangeSeconds,
  granularity,
  onRangeChange,
  onStepWindow,
  onJumpToDate,
  onResetLive,
  onGranularityChange,
  onSelectPeriod,
  onTogglePlug,
  toggling,
  onNavigate,
}: DashboardTabProps) {
  const { status, stats, chart, guard, tuyaReady, window: win, breakdown, settings } = snapshot;
  const lang = settings.language || 'en';
  const t = UI_COPY[lang].dashboard;
  const locale = lang === 'ru' ? 'ru-RU' : 'en-US';

  const isOnline = status.online;
  const isOn = status.switch_1 === true;
  const currency = settings.currency || '₽';
  const tariff = settings.tariff_per_kwh ?? 0;

  const todayDateStr = toLocalDateInputValue(Math.floor(Date.now() / 1000));
  const selectedDateStr = toLocalDateInputValue(win.endTs);

  const totalBreakdownEnergy = breakdown.reduce((acc, r) => acc + r.energyKwh, 0);
  const totalBreakdownCost = breakdown.reduce((acc, r) => acc + r.cost, 0);
  const totalBreakdownOnSec = breakdown.reduce((acc, r) => acc + r.onTimeSec, 0);

  const cardCls =
    'rounded-xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none';

  return (
    <div className="space-y-6">
      {/* Primary Device Status Row */}
      <section className={`flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center ${cardCls}`}>
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{t.cloudLabel}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                !tuyaReady
                  ? 'text-amber-600 dark:text-amber-400'
                  : isOnline
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
              }
            >
              {!tuyaReady ? t.awaitingKeys : isOnline ? t.online : t.offline}
            </span>
            {status.error && status.error !== 'credentials_missing' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-rose-600 dark:text-rose-400">{status.error}</span>
              </>
            )}
          </div>
          <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            {!tuyaReady
              ? t.titleNeedsKeys
              : !isOnline
                ? t.titleOffline
                : isOn
                  ? t.titleOn
                  : t.titleOff}
          </h2>
        </div>

        {!tuyaReady ? (
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-500"
          >
            <span>{t.openSettings}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onTogglePlug}
            disabled={toggling || !isOnline}
            className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-50 ${
              isOn
                ? 'bg-rose-600 text-white hover:bg-rose-500'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            <Power className="h-4 w-4" aria-hidden="true" />
            <span>{toggling ? t.sending : isOn ? t.turnOffPlug : t.turnOnPlug}</span>
          </button>
        )}
      </section>

      {/* 4-column KPI Metrics Strip */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label={t.kpiAria}>
        <div className={`${cardCls} p-4`}>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.power}</div>
          <div className="mt-2 whitespace-nowrap font-mono text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums sm:text-2xl">
            {isOnline ? `${status.cur_power.toFixed(1)} ${t.wattUnit}` : '—'}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {t.peak}: {stats.peakPowerW.toFixed(1)} {t.wattUnit}
          </div>
        </div>

        <div className={`${cardCls} p-4`}>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.network}</div>
          <div className="mt-2 whitespace-nowrap font-mono text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums sm:text-2xl">
            {isOnline ? `${status.cur_voltage.toFixed(1)} ${t.voltUnit}` : '—'}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {t.current}: {isOnline ? `${status.cur_current.toFixed(3)} ${t.ampUnit}` : '—'}
          </div>
        </div>

        <div className={`${cardCls} p-4`}>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.energyPeriod}</div>
          <div className="mt-2 whitespace-nowrap font-mono text-lg font-semibold text-sky-600 dark:text-sky-400 tabular-nums sm:text-2xl">
            {stats.energyKwh.toFixed(3)} {t.kwhUnit}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {t.onTimePrefix} {formatDuration(stats.onTimeSec, t.hoursShort, t.minsShort)} ({stats.onPct.toFixed(0)}%)
          </div>
        </div>

        <div className={`${cardCls} p-4`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.costPeriod}</span>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-[11px] font-medium text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300"
            >
              {t.tariffBtn}
            </button>
          </div>
          <div className="mt-2 whitespace-nowrap font-mono text-lg font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums sm:text-2xl">
            {formatMoney(stats.cost, currency, locale)}
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {tariff.toFixed(2)} {currency}/{t.kwhUnit}
          </div>
        </div>
      </section>

      {/* Power Telemetry Chart + Historical Navigation */}
      <section className={`${cardCls} p-5`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.chartTitle}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.chartHint}
            </p>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-[#0B0F17]"
            role="group"
            aria-label={t.rangeAria}
          >
            {RANGE_SECONDS.map((sec) => {
              const active = rangeSeconds === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => onRangeChange(sec)}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-300 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {t.ranges[String(sec) as keyof typeof t.ranges]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Historical Window Navigation Toolbar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800/90 dark:bg-[#0B0F17]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onStepWindow(-1)}
              aria-label={t.prevAria}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700/80 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.prevPeriod}</span>
            </button>

            <span className="px-2 font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              {formatWindowSpan(win.startTs, win.endTs)}
            </span>

            <button
              type="button"
              disabled={win.isLive}
              onClick={() => onStepWindow(1)}
              aria-label={t.nextAria}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-700/80 dark:bg-transparent dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <span>{t.nextPeriod}</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="history-date-jump" className="text-slate-500 dark:text-slate-400">
              {t.dateLabel}
            </label>
            <input
              id="history-date-jump"
              type="date"
              max={todayDateStr}
              value={selectedDateStr}
              onChange={(e) => {
                if (e.target.value) onJumpToDate(e.target.value);
              }}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#111827] dark:text-slate-100"
            />

            {!win.isLive && (
              <button
                type="button"
                onClick={onResetLive}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-sky-500/15 px-2.5 py-1 font-medium text-sky-700 transition-colors hover:bg-sky-500/25 dark:text-sky-300"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{t.nowBtn}</span>
              </button>
            )}
          </div>
        </div>

        <PowerChart buckets={chart} rangeSeconds={rangeSeconds} language={lang} />

        {/* Summary footer strip */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-slate-200/80 pt-3 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
            <span>
              {t.onSummary}:{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {formatDuration(stats.onTimeSec, t.hoursShort, t.minsShort)} ({stats.onPct.toFixed(0)}%)
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span>
              {t.avgPowerOn}:{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {stats.avgPowerOnW.toFixed(1)} {t.wattUnit}
              </strong>
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span>
              {t.totalCost}:{' '}
              <strong className="font-semibold text-emerald-600 dark:text-emerald-400">
                {formatMoney(stats.cost, currency, locale)}
              </strong>
            </span>
          </div>
          <div className="font-mono text-slate-500 tabular-nums">
            {t.coverage}: {stats.coverageHours.toFixed(1)} {t.hoursShort} ({stats.samples} {t.points})
          </div>
        </div>
      </section>

      {/* Period Breakdown & Cost Table */}
      <section className={`${cardCls} p-5`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.breakdownTitle}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.breakdownHint}
            </p>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-[#0B0F17]"
            role="group"
            aria-label={t.granularityAria}
          >
            {GRANULARITY_IDS.map((id) => {
              const active = granularity === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onGranularityChange(id)}
                  className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-300 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {t.granularities[id]}
                </button>
              );
            })}
          </div>
        </div>

        {breakdown.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-400">
            {t.breakdownEmpty}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">{t.colPeriod}</th>
                  <th className="py-2.5 px-3 text-right font-medium">{t.colOnTime}</th>
                  <th className="py-2.5 px-3 text-right font-medium">{t.colAvgPeak}</th>
                  <th className="py-2.5 px-3 text-right font-medium">{t.colEnergy}</th>
                  <th className="py-2.5 pl-3 text-right font-medium">{t.colCost}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 font-mono tabular-nums dark:divide-slate-800/70">
                {breakdown.map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => onSelectPeriod(row.startTs, row.endTs)}
                    className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    title={t.rowTitle}
                  >
                    <td className="py-2.5 pr-4 font-sans text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {row.label}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatDuration(row.onTimeSec, t.hoursShort, t.minsShort)}{' '}
                      <span className="text-slate-400 dark:text-slate-500">({row.onPct.toFixed(0)}%)</span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.avgPowerOnW.toFixed(0)} / {row.peakPowerW.toFixed(0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap">
                      {row.energyKwh.toFixed(3)} {t.kwhUnit}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      {formatMoney(row.cost, currency, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 font-mono text-xs font-semibold tabular-nums dark:border-slate-700/80 dark:bg-[#0B0F17]/60">
                  <td className="py-2.5 pr-4 font-sans text-slate-800 dark:text-slate-200">
                    {t.totalRow} ({breakdown.length})
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {formatDuration(totalBreakdownOnSec, t.hoursShort, t.minsShort)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400 dark:text-slate-500">—</td>
                  <td className="py-2.5 px-3 text-right text-sky-700 dark:text-sky-300 whitespace-nowrap">
                    {totalBreakdownEnergy.toFixed(3)} {t.kwhUnit}
                  </td>
                  <td className="py-2.5 pl-3 text-right text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                    {formatMoney(totalBreakdownCost, currency, locale)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Schedule Guard Quick Status */}
      <section className={`flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center ${cardCls}`}>
        <div className="flex items-start gap-3">
          {guard.activeWatch ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
          ) : (
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          )}
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {guard.activeWatch
                ? `${t.guardWatchActive}: ${guard.activeWatch.scheduledTime} («${guard.activeWatch.aliasName}»)`
                : guard.enabled
                  ? t.guardActive
                  : t.guardDisabled}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {guard.activeWatch
                ? `${t.guardAttempts}: ${guard.activeWatch.attempts} · ${t.guardTarget}: ${
                    guard.activeWatch.desiredState ? t.chartHoverOn : t.chartHoverOff
                  } · ${t.guardScanningNote}`
                : guard.lastResolvedSummary
                  ? `${t.guardLastResolved}: ${guard.lastResolvedSummary}`
                  : t.guardIdleHint}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('guard')}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/70"
        >
          <span>{t.openGuardLog}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </section>
    </div>
  );
}
