import {
  normalizeBgFit,
  normalizeBgPosition,
  type AppLanguage,
  type AppTheme,
  type BackgroundFit,
  type BackgroundPosition,
} from '../src/core/i18n.ts';
import {
  aggregatePowerRange,
  chooseBucketSeconds,
  computePeriodBreakdown,
  computePowerStats,
  type BreakdownGranularity,
} from '../src/core/powerAnalytics.ts';
import {
  resolveGuardCommandResult,
  stepScheduleGuard,
  type GuardAction,
  type GuardLogEntry,
  type GuardState,
  type ScheduleTimer,
} from '../src/core/scheduleGuard.ts';
import { listAvailableBackgroundsSync, resolveBackgroundImageSync } from './background.ts';
import { LocalStore, type AppSettings } from './storage.ts';
import { hasValidCredentials, TuyaCloudClient, type TuyaDeviceStatus } from './tuyaClient.ts';

const DEFAULT_POLL_INTERVAL_SEC = 5;
const GUARD_TICK_MS = 15_000;
const TIMERS_TTL_MS = 30_000;
const OFFLINE_FAILURE_THRESHOLD = 3;
const BREAKDOWN_CACHE_TTL_MS = 30_000;

export class PlugMonitorEngine {
  private store: LocalStore;
  private tuya: TuyaCloudClient;
  private pollTimer: NodeJS.Timeout | null = null;
  private guardTimer: NodeJS.Timeout | null = null;
  private timerSyncTimer: NodeJS.Timeout | null = null;
  private running = false;
  private guardQueue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();

  private cachedStatus: TuyaDeviceStatus = {
    online: false,
    switch_1: null,
    cur_power: 0,
    cur_voltage: 0,
    cur_current: 0,
    error: 'credentials_missing',
  };
  private cachedTimers: ScheduleTimer[] = [];
  private timersLoadedAt = 0;
  private lastPollAtMs = 0;
  private prevOnline: boolean | null = null;
  private prevSwitch: boolean | null = null;
  private consecutiveNetworkFailures = 0;
  private lastNetworkWarnAtMs = 0;
  private breakdownCache = new Map<
    string,
    { computedAtMs: number; samplesVersion: number; rows: ReturnType<typeof computePeriodBreakdown> }
  >();

  constructor(store: LocalStore) {
    this.store = store;
    const s = store.getSettings();
    this.tuya = new TuyaCloudClient({
      apiKey: s.api_key,
      apiSecret: s.api_secret,
      deviceId: s.device_id,
      region: s.region,
    });
    this.cachedTimers = store.getCachedCloudTimers();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitUpdate(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // never let a bad subscriber break the engine
      }
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    this.cachedTimers = this.store.getCachedCloudTimers();
    if (this.tuya.ready) {
      void this.refreshTimers(true);
    }

    this.schedulePoll(200);
    this.scheduleGuard(2500);
    this.scheduleTimerSync(TIMERS_TTL_MS);
  }

  stop(): void {
    this.running = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.guardTimer) clearTimeout(this.guardTimer);
    if (this.timerSyncTimer) clearTimeout(this.timerSyncTimer);
  }

  private getPollIntervalMs(): number {
    const sec = this.store.getSettings().poll_interval_seconds ?? DEFAULT_POLL_INTERVAL_SEC;
    return Math.max(5, Math.min(300, Math.round(sec))) * 1000;
  }

  private schedulePoll(delayMs = this.getPollIntervalMs()): void {
    if (!this.running) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => {
      void this.runPollCycle();
    }, delayMs);
  }

  private scheduleGuard(delayMs = GUARD_TICK_MS): void {
    if (!this.running) return;
    this.guardTimer = setTimeout(() => {
      void this.runGuardCycle(false);
    }, delayMs);
  }

  private scheduleTimerSync(delayMs = TIMERS_TTL_MS): void {
    if (!this.running) return;
    this.timerSyncTimer = setTimeout(() => {
      void this.runTimerSyncCycle();
    }, delayMs);
  }

  private async runTimerSyncCycle(): Promise<void> {
    try {
      if (this.tuya.ready) {
        const before = JSON.stringify(this.cachedTimers);
        await this.refreshTimers(true);
        const after = JSON.stringify(this.cachedTimers);
        if (before !== after) {
          this.emitUpdate();
        }
      }
    } catch (err) {
      console.error('[engine] timer sync error:', err);
    } finally {
      this.scheduleTimerSync(TIMERS_TTL_MS);
    }
  }

  private logTransientTuyaError(errMsg: string | null, attemptCount: number): void {
    const now = Date.now();
    if (attemptCount <= OFFLINE_FAILURE_THRESHOLD || now - this.lastNetworkWarnAtMs >= 5 * 60_000) {
      this.lastNetworkWarnAtMs = now;
      console.warn(
        `[tuya] poll error (${attemptCount}/${OFFLINE_FAILURE_THRESHOLD}): ${errMsg || 'unknown network error'}`
      );
    }
  }

  private async pollTuyaStatusDebounced(): Promise<TuyaDeviceStatus> {
    const raw = await this.tuya.getStatus();
    if (!raw.transientError) {
      if (this.consecutiveNetworkFailures > 0) {
        console.log(`[tuya] connection restored after ${this.consecutiveNetworkFailures} failed attempt(s)`);
      }
      this.consecutiveNetworkFailures = 0;
      return raw;
    }

    if (raw.error === 'credentials_missing') {
      this.consecutiveNetworkFailures = 0;
      return raw;
    }

    this.consecutiveNetworkFailures += 1;
    this.logTransientTuyaError(raw.error, this.consecutiveNetworkFailures);

    // Keep last known online status on brief 1-2 transient cloud timeouts so UI & Telegram don't flap
    if (this.consecutiveNetworkFailures < OFFLINE_FAILURE_THRESHOLD && this.prevOnline === true) {
      return {
        ...this.cachedStatus,
        online: true,
        error: null,
        transientError: true,
      };
    }

    return raw;
  }

  private async runPollCycle(): Promise<void> {
    try {
      const status = await this.pollTuyaStatusDebounced();
      this.cachedStatus = status;
      this.lastPollAtMs = Date.now();

      if (status.online && status.switch_1 !== null && !status.transientError) {
        this.store.addSample({
          ts: Math.floor(Date.now() / 1000),
          powerW: status.cur_power,
          switchOn: status.switch_1,
          voltageV: status.cur_voltage,
          currentA: status.cur_current,
          online: true,
        });
      }

      const settings = this.store.getSettings();
      const isRu = settings.language === 'ru';
      if (this.tuya.ready && settings.notify_on_status_change) {
        if (this.prevOnline !== null) {
          if (this.prevOnline && !status.online) {
            await this.dispatchTelegram(
              isRu ? '⚠️ <b>Розетка потеряла связь</b>' : '⚠️ <b>Plug lost connection</b>'
            ).catch(() => false);
          } else if (!this.prevOnline && status.online) {
            await this.dispatchTelegram(
              isRu ? '✅ <b>Розетка снова в сети</b>' : '✅ <b>Plug back online</b>'
            ).catch(() => false);
          }
        }
        if (
          status.online &&
          !status.transientError &&
          this.prevSwitch !== null &&
          status.switch_1 !== null &&
          this.prevSwitch !== status.switch_1
        ) {
          await this.dispatchTelegram(
            status.switch_1
              ? isRu ? '🟢 <b>Розетка включена</b>' : '🟢 <b>Plug turned ON</b>'
              : isRu ? '🔴 <b>Розетка выключена</b>' : '🔴 <b>Plug turned OFF</b>'
          ).catch(() => false);
        }
      }

      if (this.tuya.ready && status.error !== 'credentials_missing') {
        this.prevOnline = status.online;
        if (status.online && !status.transientError && status.switch_1 !== null) {
          this.prevSwitch = status.switch_1;
        }
      }
      this.emitUpdate();
    } catch (err) {
      console.error('[engine] poll error:', err);
    } finally {
      this.schedulePoll(this.getPollIntervalMs());
    }
  }

  private async runGuardCycle(forceScan: boolean): Promise<void> {
    try {
      await this.executeGuardStep(forceScan);
    } catch (err) {
      console.error('[engine] guard error:', err);
    } finally {
      if (!forceScan) {
        this.scheduleGuard(GUARD_TICK_MS);
      }
    }
  }

  executeGuardStep(forceScan = false): Promise<GuardState> {
    const task = this.guardQueue
      .catch(() => {})
      .then(() => this.executeGuardStepInternal(forceScan));
    this.guardQueue = task;
    return task;
  }

  private async executeGuardStepInternal(forceScan: boolean): Promise<GuardState> {
    if (!this.tuya.ready) {
      return this.store.getGuardState();
    }

    const prevState = this.store.getGuardState();
    const pollMs = this.getPollIntervalMs();
    const guardMaxStaleMs = prevState.activeWatch ? 4500 : Math.max(4500, pollMs - 500);
    if (forceScan || Date.now() - this.lastPollAtMs > guardMaxStaleMs) {
      this.cachedStatus = await this.pollTuyaStatusDebounced();
      this.lastPollAtMs = Date.now();
    }

    const settings = this.store.getSettings();
    const isRu = settings.language === 'ru';
    const timers = await this.getTimers(forceScan);
    const nowMs = Date.now();

    const { state: nextState, actions } = stepScheduleGuard(
      prevState,
      timers,
      {
        online: this.cachedStatus.online,
        switchOn: this.cachedStatus.switch_1,
        error: this.cachedStatus.error,
      },
      nowMs,
      {
        timeZone: settings.timezone,
        catchupWindowMinutes: settings.catchup_window_minutes,
        verificationDelayMinutes: settings.verification_delay_minutes,
        forceScan,
        language: settings.language,
      }
    );

    await this.store.saveGuardState(nextState);
    await this.processGuardActions(actions);

    if (forceScan && actions.length === 0) {
      const statusText = this.cachedStatus.online
        ? this.cachedStatus.switch_1
          ? isRu ? 'включена' : 'ON'
          : isRu ? 'выключена' : 'OFF'
        : isRu ? 'не в сети' : 'offline';
      await this.store.appendGuardLog({
        ts: Date.now(),
        level: 'info',
        title: isRu ? 'Ручная проверка: расписания в норме' : 'Manual check: schedules OK',
        detail: isRu
          ? `Розетка ${statusText}. Пропущенных событий за последние ${settings.catchup_window_minutes} мин не обнаружено.`
          : `Plug is ${statusText}. No missed schedule events found in the last ${settings.catchup_window_minutes} min.`,
        telegramSent: false,
      });
    }

    if (actions.length > 0 || forceScan) {
      this.emitUpdate();
    }
    return this.store.getGuardState();
  }

  private async processGuardActions(actions: GuardAction[]): Promise<void> {
    const lang = this.store.getSettings().language;
    for (const action of actions) {
      try {
        if (action.type === 'log_only') {
          await this.store.appendGuardLog({
            ts: Date.now(),
            level: action.level,
            title: action.title,
            detail: action.detail,
            telegramSent: false,
          });
        } else if (action.type === 'notify_telegram') {
          const sent = await this.dispatchTelegram(action.text).catch(() => false);
          await this.store.appendGuardLog({
            ts: Date.now(),
            level: action.level,
            title: action.title,
            detail: action.detail,
            telegramSent: sent,
          });
        } else if (action.type === 'send_command') {
          const result = await this.toggleSwitch(action.desiredState, true);
          const confirmed = result.success ? action.desiredState : this.cachedStatus.switch_1;
          const resolved = resolveGuardCommandResult(
            this.store.getGuardState(),
            result.success,
            confirmed,
            Date.now(),
            result.error,
            lang
          );
          await this.store.saveGuardState(resolved.state);
          await this.processGuardActions(resolved.actions);
        }
      } catch (err) {
        console.error('[engine] guard action error:', err);
      }
    }
  }

  async toggleSwitch(turnOn: boolean, fromGuard = false): Promise<{ success: boolean; error?: string }> {
    const isRu = this.store.getSettings().language === 'ru';
    if (!this.tuya.ready) {
      return {
        success: false,
        error: isRu ? 'Заполните API-ключи во вкладке «Настройки»' : 'Enter API keys in Settings first',
      };
    }
    if (!this.cachedStatus.online) {
      return {
        success: false,
        error: isRu ? 'Розетка не в сети — команда не пройдёт' : 'Plug is offline — command cannot be delivered',
      };
    }

    const res = await this.tuya.toggleSwitch(turnOn);
    if (!res.success) {
      return {
        success: false,
        error: res.msg || (isRu ? 'Не удалось отправить команду Tuya' : 'Failed to send Tuya command'),
      };
    }

    this.cachedStatus = {
      ...this.cachedStatus,
      switch_1: turnOn,
      cur_power: turnOn ? this.cachedStatus.cur_power : 0,
      cur_current: turnOn ? this.cachedStatus.cur_current : 0,
    };
    if (!fromGuard) {
      this.prevSwitch = turnOn;
    }
    this.emitUpdate();
    return { success: true };
  }

  async getTimers(forceRefresh = false): Promise<ScheduleTimer[]> {
    if (!this.tuya.ready) {
      return [];
    }

    const age = Date.now() - this.timersLoadedAt;
    if (!forceRefresh && this.cachedTimers.length > 0 && age < TIMERS_TTL_MS) {
      return this.cachedTimers;
    }

    return this.refreshTimers(forceRefresh);
  }

  async refreshTimers(force = false): Promise<ScheduleTimer[]> {
    if (!this.tuya.ready) {
      return [];
    }
    if (!force && Date.now() - this.timersLoadedAt < 5000 && this.cachedTimers.length > 0) {
      return this.cachedTimers;
    }
    const res = await this.tuya.getTimers();
    if (res.ok) {
      this.cachedTimers = res.timers;
      this.timersLoadedAt = Date.now();
      await this.store.saveCachedCloudTimers(res.timers);
    } else if (this.cachedTimers.length === 0) {
      this.cachedTimers = this.store.getCachedCloudTimers();
    }
    return this.cachedTimers;
  }

  async addTimer(input: {
    alias_name: string;
    time: string;
    loops: string;
    turn_on: boolean;
  }): Promise<{ success: boolean; error?: string; timer?: ScheduleTimer }> {
    const settings = this.store.getSettings();
    const isRu = settings.language === 'ru';
    if (!this.tuya.ready) {
      return {
        success: false,
        error: isRu ? 'Сначала заполните API-ключи во вкладке «Настройки»' : 'Enter API keys in Settings first',
      };
    }

    const res = await this.tuya.addTimer({
      alias_name: input.alias_name,
      time: input.time,
      timezone_id: settings.timezone,
      loops: input.loops,
      functions: [{ code: 'switch_1', value: input.turn_on }],
    });
    if (!res.success) {
      return {
        success: false,
        error: res.msg || (isRu ? 'Ошибка добавления расписания в Tuya' : 'Failed to add Tuya schedule'),
      };
    }
    await this.refreshTimers(true);
    this.emitUpdate();
    return { success: true };
  }

  async deleteTimer(timerId: string): Promise<{ success: boolean; error?: string }> {
    const isRu = this.store.getSettings().language === 'ru';
    if (!this.tuya.ready) {
      return {
        success: false,
        error: isRu ? 'Сначала заполните API-ключи во вкладке «Настройки»' : 'Enter API keys in Settings first',
      };
    }

    const res = await this.tuya.deleteTimer(timerId);
    if (!res.success) {
      return {
        success: false,
        error: res.msg || (isRu ? 'Ошибка удаления расписания' : 'Failed to delete schedule'),
      };
    }
    await this.refreshTimers(true);
    this.emitUpdate();
    return { success: true };
  }

  async updateSettings(patch: {
    api_key?: string;
    api_secret?: string;
    device_id?: string;
    region?: AppSettings['region'];
    timezone?: string;
    language?: AppLanguage;
    theme?: AppTheme;
    tariff_per_kwh?: number;
    currency?: string;
    telegram_token?: string;
    telegram_chat_id?: string;
    telegram_enabled?: boolean;
    notify_on_status_change?: boolean;
    catchup_enabled?: boolean;
    catchup_window_minutes?: number;
    verification_delay_minutes?: number;
    poll_interval_seconds?: number;
    background_image?: string;
    background_opacity?: number;
    background_fit?: BackgroundFit;
    background_position?: BackgroundPosition;
  }): Promise<AppSettings> {
    const current = this.store.getSettings();
    const cleaned: Partial<AppSettings> = { ...patch };

    if (!patch.api_secret || patch.api_secret.startsWith('••••')) {
      delete cleaned.api_secret;
    }
    if (!patch.telegram_token || patch.telegram_token.startsWith('••••')) {
      delete cleaned.telegram_token;
    }

    const updated = await this.store.saveSettings({
      ...current,
      ...cleaned,
    });

    this.tuya.updateCredentials({
      apiKey: updated.api_key,
      apiSecret: updated.api_secret,
      deviceId: updated.device_id,
      region: updated.region,
    });

    if (
      patch.tariff_per_kwh !== undefined ||
      patch.timezone !== undefined ||
      patch.language !== undefined ||
      patch.poll_interval_seconds !== undefined
    ) {
      this.breakdownCache.clear();
    }

    if (patch.poll_interval_seconds !== undefined && this.running) {
      this.schedulePoll(this.getPollIntervalMs());
    }

    if (
      hasValidCredentials({
        apiKey: updated.api_key,
        apiSecret: updated.api_secret,
        deviceId: updated.device_id,
      })
    ) {
      this.prevOnline = null;
      this.prevSwitch = null;
      this.consecutiveNetworkFailures = 0;
      const status = await this.tuya.getStatus();
      this.cachedStatus = status;
      this.lastPollAtMs = Date.now();
      void this.refreshTimers(true);
    } else {
      this.cachedTimers = [];
      this.consecutiveNetworkFailures = 0;
      this.cachedStatus = {
        online: false,
        switch_1: null,
        cur_power: 0,
        cur_voltage: 0,
        cur_current: 0,
        error: 'credentials_missing',
      };
    }

    this.emitUpdate();
    return updated;
  }

  async applyBackgroundSetting(nextImage?: string): Promise<void> {
    if (nextImage !== undefined) {
      await this.store.saveSettings({ background_image: nextImage });
    }
    this.emitUpdate();
  }

  async sendTelegramDirect(token: string, chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
        }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await res.json()) as { ok?: boolean; description?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.description || `HTTP ${res.status}` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Сетевая ошибка Telegram' };
    }
  }

  async dispatchTelegram(text: string): Promise<boolean> {
    const s = this.store.getSettings();
    if (!s.telegram_enabled) return false;
    if (!s.telegram_token || s.telegram_token === '---' || !s.telegram_chat_id || s.telegram_chat_id === '---') {
      return false;
    }
    const result = await this.sendTelegramDirect(s.telegram_token, s.telegram_chat_id, text);
    return result.ok;
  }

  async clearGuardLogs(): Promise<void> {
    await this.store.clearGuardLogs();
    this.emitUpdate();
  }

  async clearPowerHistory(): Promise<void> {
    this.breakdownCache.clear();
    await this.store.clearPowerHistory();
    this.emitUpdate();
  }

  getDashboardSnapshot(
    rangeSeconds = 86400,
    endTsParam?: number,
    granularity: BreakdownGranularity = 'day'
  ) {
    const nowSec = Math.floor(Date.now() / 1000);
    const endTs =
      typeof endTsParam === 'number' && Number.isFinite(endTsParam) && endTsParam > 0
        ? Math.min(nowSec, Math.floor(endTsParam))
        : nowSec;
    const startTs = Math.max(0, endTs - rangeSeconds);
    const isLive = !endTsParam || endTs >= nowSec - 15;
    const pollSec = Math.max(5, Math.min(300, Math.round(this.store.getSettings().poll_interval_seconds ?? DEFAULT_POLL_INTERVAL_SEC)));
    const bucketSeconds = chooseBucketSeconds(rangeSeconds, pollSec);
    const s = this.store.getSettings();
    const oldestTs = this.store.getOldestSampleTs();

    const rangeSamples = this.store.getSamplesInRange(startTs, endTs);
    const chart = aggregatePowerRange(rangeSamples, startTs, endTs, bucketSeconds);
    const stats = computePowerStats(rangeSamples, startTs, endTs, pollSec, s.tariff_per_kwh);

    let breakdownStart = startTs;
    if (granularity === 'hour') {
      breakdownStart = rangeSeconds > 7 * 86400 ? Math.max(startTs, endTs - 7 * 86400) : startTs;
    } else if (granularity === 'day') {
      breakdownStart =
        rangeSeconds >= 7 * 86400
          ? startTs
          : Math.max(oldestTs ?? startTs, endTs - 30 * 86400);
    } else {
      // 'week' | 'month': cover all stored history up to endTs
      breakdownStart = oldestTs !== null ? Math.min(oldestTs, startTs) : startTs;
    }

    const lang = s.language === 'ru' ? 'ru' : 'en';
    const samplesVersion = this.store.getSamplesVersion();
    const bdCacheKey = `${granularity}|${breakdownStart}|${isLive ? 'live' : endTs}|${s.timezone}|${s.tariff_per_kwh}|${lang}|${pollSec}`;
    const cachedBd = this.breakdownCache.get(bdCacheKey);
    const nowMs = Date.now();
    let breakdown: ReturnType<typeof computePeriodBreakdown>;

    if (
      cachedBd &&
      cachedBd.samplesVersion === samplesVersion &&
      (!isLive || nowMs - cachedBd.computedAtMs < BREAKDOWN_CACHE_TTL_MS)
    ) {
      breakdown = cachedBd.rows;
    } else {
      const breakdownSamples = this.store.getSamplesInRange(breakdownStart, endTs);
      breakdown = computePeriodBreakdown(breakdownSamples, {
        startTs: breakdownStart,
        endTs,
        granularity,
        timeZone: s.timezone,
        tariffPerKwh: s.tariff_per_kwh,
        pollIntervalSec: pollSec,
        language: lang,
      });
      if (this.breakdownCache.size > 24) {
        this.breakdownCache.clear();
      }
      this.breakdownCache.set(bdCacheKey, {
        computedAtMs: nowMs,
        samplesVersion,
        rows: breakdown,
      });
    }

    const mask = (v: string) => (v && v !== '---' ? `••••${v.slice(-4)}` : '');

    const bg = resolveBackgroundImageSync(s.background_image);
    const bgLists = listAvailableBackgroundsSync();
    const backgroundUrl = bg ? `/api/background?v=${encodeURIComponent(`${bg.filename}_${Math.floor(bg.mtimeMs)}`)}` : null;

    return {
      tuyaReady: this.tuya.ready,
      status: this.cachedStatus,
      timers: this.cachedTimers,
      guard: this.store.getGuardState(),
      guardLogs: this.store.getGuardLogs().slice(0, 40),
      chart,
      stats,
      window: {
        startTs,
        endTs,
        isLive,
        oldestTs,
      },
      breakdown,
      breakdownGranularity: granularity,
      settings: {
        api_key: s.api_key === '---' ? '' : s.api_key,
        has_api_secret: Boolean(s.api_secret && s.api_secret !== '---'),
        api_secret_masked: mask(s.api_secret),
        device_id: s.device_id === '---' ? '' : s.device_id,
        region: s.region,
        timezone: s.timezone,
        language: s.language === 'ru' ? 'ru' : 'en',
        theme: s.theme === 'light' ? 'light' : 'dark',
        tariff_per_kwh: s.tariff_per_kwh,
        currency: s.currency || '₽',
        has_telegram_token: Boolean(s.telegram_token && s.telegram_token !== '---'),
        telegram_token_masked: mask(s.telegram_token),
        telegram_chat_id: s.telegram_chat_id === '---' ? '' : s.telegram_chat_id,
        telegram_enabled: s.telegram_enabled,
        notify_on_status_change: s.notify_on_status_change,
        catchup_enabled: s.catchup_enabled,
        catchup_window_minutes: s.catchup_window_minutes,
        verification_delay_minutes: s.verification_delay_minutes ?? 1,
        poll_interval_seconds: pollSec,
        background_image:
          s.background_image && s.background_image !== 'auto' ? s.background_image : 'none',
        background_opacity: s.background_opacity ?? 82,
        background_fit: normalizeBgFit(s.background_fit),
        background_position: normalizeBgPosition(s.background_position),
        background_url: backgroundUrl,
        available_backgrounds: bgLists.all,
        uploaded_backgrounds: bgLists.uploaded,
      },
    };
  }

  getGuardLogs(): GuardLogEntry[] {
    return this.store.getGuardLogs();
  }
}
