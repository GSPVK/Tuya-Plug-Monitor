import { useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { UI_COPY, type AppLanguage } from '../core/i18n';
import type { ScheduleTimer } from '../core/scheduleGuard';

interface ScheduleTabProps {
  timers: ScheduleTimer[];
  catchupEnabled: boolean;
  verificationDelayMinutes: number;
  language: AppLanguage;
  onRefreshTimers: () => Promise<void>;
  onAddTimer: (data: {
    alias_name: string;
    time: string;
    loops: string;
    turn_on: boolean;
  }) => Promise<{ success: boolean; error?: string }>;
  onDeleteTimer: (id: string) => Promise<{ success: boolean; error?: string }>;
  onToggleCatchup: (enabled: boolean) => Promise<void>;
  onSaveDelay: (minutes: number) => Promise<void>;
}

const WEEKDAY_INDICES = [1, 2, 3, 4, 5, 6, 0] as const;

function formatLoopsHuman(loops: string, language: AppLanguage): string {
  const t = UI_COPY[language].schedule;
  if (!loops || loops.length !== 7 || loops === '0000000') return t.once;
  if (loops === '1111111') return t.daily;
  if (loops === '0111110') return t.weekdaysShort;
  if (loops === '1000001') return t.weekendsShort;
  return WEEKDAY_INDICES.map((tuyaIdx, uiIdx) => ({ tuyaIdx, label: t.weekdays[uiIdx] }))
    .filter((d) => loops[d.tuyaIdx] === '1')
    .map((d) => d.label)
    .join(', ');
}

export function ScheduleTab({
  timers,
  catchupEnabled,
  verificationDelayMinutes,
  language,
  onRefreshTimers,
  onAddTimer,
  onDeleteTimer,
  onToggleCatchup,
  onSaveDelay,
}: ScheduleTabProps) {
  const t = UI_COPY[language].schedule;
  const [time, setTime] = useState('18:30');
  const [alias, setAlias] = useState('');
  const [turnOn, setTurnOn] = useState(false);
  const [selectedDays, setSelectedDays] = useState<Record<number, boolean>>({
    1: true,
    2: true,
    3: true,
    4: true,
    5: true,
    6: true,
    0: true,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [delayInput, setDelayInput] = useState(String(verificationDelayMinutes ?? 1));
  const [dirtyDelay, setDirtyDelay] = useState(false);
  const [savingDelay, setSavingDelay] = useState(false);
  const [delayFeedback, setDelayFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!dirtyDelay && delayInput !== String(verificationDelayMinutes ?? 1)) {
    setDelayInput(String(verificationDelayMinutes ?? 1));
  }

  const handleSaveDelay = async (e: React.FormEvent) => {
    e.preventDefault();
    setDelayFeedback(null);
    const parsed = Number(delayInput.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 60) {
      setDelayFeedback({ type: 'err', text: t.delayErr });
      return;
    }
    setSavingDelay(true);
    try {
      await onSaveDelay(Math.round(parsed * 10) / 10);
      setDirtyDelay(false);
      setDelayFeedback({ type: 'ok', text: t.delaySavedOk });
    } finally {
      setSavingDelay(false);
    }
  };

  const toggleDay = (tuyaIdx: number) => {
    setSelectedDays((prev) => ({ ...prev, [tuyaIdx]: !prev[tuyaIdx] }));
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshTimers();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const loopsArr = ['0', '0', '0', '0', '0', '0', '0'];
    let anySelected = false;
    for (let i = 0; i < 7; i++) {
      if (selectedDays[i]) {
        loopsArr[i] = '1';
        anySelected = true;
      }
    }
    if (!anySelected) {
      setFeedback({ type: 'err', text: t.selectOneDayErr });
      return;
    }

    setSubmitting(true);
    const res = await onAddTimer({
      alias_name: alias.trim() || (turnOn ? t.defaultAliasOn : t.defaultAliasOff),
      time: time.trim(),
      loops: loopsArr.join(''),
      turn_on: turnOn,
    });
    setSubmitting(false);

    if (res.success) {
      setAlias('');
      setFeedback({ type: 'ok', text: t.addedOk });
    } else {
      setFeedback({ type: 'err', text: res.error || t.addErr });
    }
  };

  const cardCls =
    'rounded-xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none';
  const inputCls =
    'mt-1.5 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:placeholder:text-slate-500';

  return (
    <div className="space-y-6">
      {/* Existing Schedules */}
      <section className={cardCls}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.activeTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.activeHint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/70"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t.refreshCloud}</span>
          </button>
        </div>

        {timers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-400">
            {t.empty}
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 border-t border-b border-slate-200/80 dark:divide-slate-800/80 dark:border-slate-800/80">
            {timers.map((item) => {
              const id = item.timer_id || item.id;
              const fn = item.functions?.find((f) => f.code === 'switch_1');
              const isTurnOn = Boolean(fn?.value);
              return (
                <div
                  key={id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-mono text-base font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {item.time}
                    </span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {item.alias_name || t.noName}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span
                      className={`font-mono text-xs font-semibold ${
                        isTurnOn ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isTurnOn ? t.onWord : t.offWord}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {formatLoopsHuman(item.loops, language)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void onDeleteTimer(id)}
                    aria-label={`${t.deleteAria} ${item.alias_name || item.time}`}
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-slate-500 transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.deleteBtn}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add Schedule Form */}
      <section className={cardCls}>
        <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          {t.addTitle}
        </h3>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="sched-time" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.timeLabel}
              </label>
              <input
                id="sched-time"
                type="text"
                inputMode="numeric"
                maxLength={5}
                pattern="^([01]?\d|2[0-3]):[0-5]\d$"
                placeholder="18:30"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                required
                className={`${inputCls} font-mono`}
              />
            </div>

            <div>
              <label htmlFor="sched-action" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.actionLabel}
              </label>
              <select
                id="sched-action"
                value={turnOn ? 'on' : 'off'}
                onChange={(e) => setTurnOn(e.target.value === 'on')}
                className={inputCls}
              >
                <option value="on">{t.actionOn}</option>
                <option value="off">{t.actionOff}</option>
              </select>
            </div>

            <div>
              <label htmlFor="sched-alias" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.aliasLabel}
              </label>
              <input
                id="sched-alias"
                type="text"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                placeholder={t.aliasPlaceholder}
                maxLength={60}
                className={inputCls}
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">{t.weekdaysLabel}</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {WEEKDAY_INDICES.map((tuyaIdx, uiIdx) => {
                const active = Boolean(selectedDays[tuyaIdx]);
                return (
                  <button
                    key={tuyaIdx}
                    type="button"
                    onClick={() => toggleDay(tuyaIdx)}
                    aria-pressed={active}
                    className={`min-w-[44px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200'
                        : 'border-slate-300 bg-slate-50 text-slate-600 hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    {t.weekdays[uiIdx]}
                  </button>
                );
              })}
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`text-xs font-medium ${
                feedback.type === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{submitting ? t.saving : t.addBtn}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Master Watchdog Toggle & Delay Setting */}
      <section className={cardCls}>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={catchupEnabled}
            onChange={(e) => void onToggleCatchup(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-slate-300 bg-slate-50 text-sky-600 focus:ring-sky-500 dark:border-slate-600 dark:bg-[#0B0F17] dark:text-sky-500"
          />
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.watchdogTitle}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {t.watchdogDesc}
            </p>
          </div>
        </label>

        <form
          onSubmit={handleSaveDelay}
          className="mt-4 flex flex-col gap-3 border-t border-slate-200/80 pt-4 sm:flex-row sm:items-end sm:justify-between dark:border-slate-800/80"
        >
          <div className="flex-1">
            <label htmlFor="sched-guard-delay" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.delayLabel}
            </label>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{t.delayHint}</p>
            {delayFeedback && (
              <p
                role="status"
                className={`mt-1.5 text-xs font-medium ${
                  delayFeedback.type === 'ok'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {delayFeedback.text}
              </p>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <input
              id="sched-guard-delay"
              type="number"
              min={0}
              max={60}
              step="0.5"
              value={delayInput}
              onChange={(e) => {
                setDelayInput(e.target.value);
                setDirtyDelay(true);
              }}
              className="w-24 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={savingDelay}
              className="inline-flex items-center whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-sky-500/60 hover:text-sky-700 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:text-sky-200"
            >
              {savingDelay ? t.saving : t.delaySaveBtn}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
