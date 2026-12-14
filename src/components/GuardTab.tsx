import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Play,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { UI_COPY } from '../core/i18n';
import type { DashboardSnapshot } from '../types';

interface GuardTabProps {
  snapshot: DashboardSnapshot;
  onScanNow: () => Promise<void>;
  onClearLogs: () => Promise<void>;
}

function formatClock(tsMs: number, locale: string): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function GuardTab({
  snapshot,
  onScanNow,
  onClearLogs,
}: GuardTabProps) {
  const { guard, guardLogs, tuyaReady, settings } = snapshot;
  const lang = settings.language || 'en';
  const t = UI_COPY[lang].guard;
  const locale = lang === 'ru' ? 'ru-RU' : 'en-US';

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const watch = guard.activeWatch;
  const secondsUntilNextScan = watch
    ? Math.min(60, Math.max(0, Math.ceil((watch.nextCheckAtMs - nowMs) / 1000)))
    : null;

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const cardCls =
    'rounded-xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none';

  return (
    <div className="space-y-6">
      {/* Watchdog State Overview */}
      <section className={cardCls}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div className="flex items-start gap-3">
            {watch ? (
              <Activity className="mt-0.5 h-5 w-5 shrink-0 text-amber-500 dark:text-amber-400" aria-hidden="true" />
            ) : (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>{t.statusCaption}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    guard.enabled && tuyaReady
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500'
                  }
                >
                  {!tuyaReady ? t.awaitingKeys : guard.enabled ? t.enabled : t.disabled}
                </span>
              </div>

              <h2 className="mt-1 font-display text-xl font-semibold text-slate-900 dark:text-slate-50">
                {watch
                  ? `${t.activeFor} ${watch.scheduledTime} (${
                      watch.desiredState ? t.onWord : t.offWord
                    })`
                  : t.idleTitle}
              </h2>

              {watch ? (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                  <span>{t.eventLabel}: «{watch.aliasName}»</span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span>{t.attemptsLabel}: {watch.attempts}</span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span>{t.retriesLabel}: {watch.commandRetries}</span>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span className="text-amber-600 dark:text-amber-300">
                    {t.nextScanIn}: {secondsUntilNextScan} {t.secShort}
                  </span>
                </div>
              ) : (
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {t.idleHint}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={busy || !guard.enabled || !tuyaReady}
            onClick={() => void runAction(onScanNow)}
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:border-sky-500/60 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:hover:bg-slate-800/80"
          >
            <Play className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>{t.scanNow}</span>
          </button>
        </div>
      </section>

      {/* Guard & Telegram Event Log */}
      <section className={cardCls}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.logTitle}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.logHint}
            </p>
          </div>

          {guardLogs.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction(onClearLogs)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.clearLog}</span>
            </button>
          )}
        </div>

        {guardLogs.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-400">
            {t.logEmpty}
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 border-t border-b border-slate-200/80 dark:divide-slate-800/80 dark:border-slate-800/80">
            {guardLogs.map((log) => {
              const colorClass =
                log.level === 'success'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : log.level === 'warning'
                    ? 'text-amber-600 dark:text-amber-400'
                    : log.level === 'error'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-sky-600 dark:text-sky-400';

              return (
                <div key={log.id} className="flex items-start justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono text-slate-500 tabular-nums">
                        {formatClock(log.ts, locale)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                      <span className={`font-semibold ${colorClass}`}>{log.title}</span>
                      {log.telegramSent && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            {t.tgSent}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">{log.detail}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
