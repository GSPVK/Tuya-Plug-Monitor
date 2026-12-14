import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppLanguage, AppTheme, BackgroundFit, BackgroundPosition } from '../src/core/i18n.ts';
import type { PowerSample } from '../src/core/powerAnalytics.ts';
import {
  createInitialGuardState,
  type GuardLogEntry,
  type GuardState,
  type ScheduleTimer,
} from '../src/core/scheduleGuard.ts';
import type { TuyaRegion } from './tuyaClient.ts';

export interface AppSettings {
  api_key: string;
  api_secret: string;
  device_id: string;
  region: TuyaRegion;
  timezone: string;
  language: AppLanguage;
  theme: AppTheme;
  tariff_per_kwh: number;
  currency: string;
  telegram_token: string;
  telegram_chat_id: string;
  telegram_enabled: boolean;
  notify_on_status_change: boolean;
  catchup_enabled: boolean;
  catchup_window_minutes: number;
  verification_delay_minutes: number;
  poll_interval_seconds: number;
  background_image: string;
  background_opacity: number;
  background_fit: BackgroundFit;
  background_position: BackgroundPosition;
}

export const DEFAULT_SETTINGS: AppSettings = {
  api_key: '',
  api_secret: '',
  device_id: '',
  region: 'eu',
  timezone: 'Europe/Moscow',
  language: 'en',
  theme: 'dark',
  tariff_per_kwh: 6.0,
  currency: '₽',
  telegram_token: '',
  telegram_chat_id: '',
  telegram_enabled: false,
  notify_on_status_change: true,
  catchup_enabled: true,
  catchup_window_minutes: 120,
  verification_delay_minutes: 1,
  poll_interval_seconds: 5,
  background_image: 'none',
  background_opacity: 82,
  background_fit: 'cover',
  background_position: 'center',
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const HISTORY_FILE = path.join(DATA_DIR, 'power_history.json');
const GUARD_FILE = path.join(DATA_DIR, 'guard_state.json');
const GUARD_LOG_FILE = path.join(DATA_DIR, 'guard_log.json');
const CACHED_TIMERS_FILE = path.join(DATA_DIR, 'cached_timers.json');

const MAX_AGE_SECONDS = 365 * 86400;
const MAX_GUARD_LOGS = 150;

export class LocalStore {
  private settings: AppSettings = { ...DEFAULT_SETTINGS };
  private samples: PowerSample[] = [];
  private guardState: GuardState = createInitialGuardState(true);
  private guardLogs: GuardLogEntry[] = [];
  private cachedCloudTimers: ScheduleTimer[] = [];
  private writeQueues = new Map<string, Promise<void>>();
  private flushTimer: NodeJS.Timeout | null = null;
  private samplesDirty = false;
  private samplesVersion = 0;
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(DATA_DIR, { recursive: true });

    this.settings = await this.readJson<AppSettings>(SETTINGS_FILE, { ...DEFAULT_SETTINGS });
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      if ((this.settings as unknown as Record<string, unknown>)[k] === undefined) {
        (this.settings as unknown as Record<string, unknown>)[k] = v;
      }
    }
    if (!this.settings.background_image || this.settings.background_image === 'auto') {
      this.settings.background_image = 'none';
    }

    const loadedSamples = await this.readJson<PowerSample[]>(HISTORY_FILE, []);
    this.samples = Array.isArray(loadedSamples)
      ? loadedSamples.filter((s) => s && typeof s.ts === 'number').sort((a, b) => a.ts - b.ts)
      : [];

    this.guardState = await this.readJson<GuardState>(
      GUARD_FILE,
      createInitialGuardState(this.settings.catchup_enabled)
    );
    this.guardState.enabled = this.settings.catchup_enabled;

    const isRu = this.settings.language === 'ru';
    this.guardLogs = await this.readJson<GuardLogEntry[]>(GUARD_LOG_FILE, [
      {
        id: 'seed_init',
        ts: Date.now(),
        level: 'info',
        title: isRu ? 'Система контроля расписания запущена' : 'Schedule guard initialized',
        detail: isRu
          ? 'Ожидание ближайшего события расписания. При пропуске или потере связи включится минутное сканирование.'
          : 'Waiting for the next scheduled event. 1-minute verification scanning will start automatically if a switch is missed or offline.',
        telegramSent: false,
      },
    ]);

    const loadedCloudTimers = await this.readJson<ScheduleTimer[]>(CACHED_TIMERS_FILE, []);
    if (Array.isArray(loadedCloudTimers)) {
      this.cachedCloudTimers = loadedCloudTimers;
    }

    this.cleanupOld(365);
    this.initialized = true;
  }

  private async readJson<T>(filePath: string, fallback: T): Promise<T> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJson(filePath: string, data: unknown, compact = false): Promise<void> {
    const prev = this.writeQueues.get(filePath) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(async () => {
        const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
        try {
          const serialized = compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
          await fs.writeFile(tmp, serialized, 'utf8');
          await fs.rename(tmp, filePath);
        } catch (err) {
          console.error(`[storage] writeJson error for ${path.basename(filePath)}:`, err);
          await fs.unlink(tmp).catch(() => {});
        }
      });
    this.writeQueues.set(filePath, next);
    return next;
  }

  private scheduleHistoryFlush(): void {
    this.samplesDirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.samplesDirty) {
        this.samplesDirty = false;
        void this.writeJson(HISTORY_FILE, this.samples, true);
      }
    }, 60_000);
  }

  async flushHistoryNow(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.samplesDirty) {
      this.samplesDirty = false;
      await this.writeJson(HISTORY_FILE, this.samples, true);
    }
  }

  getSettings(): AppSettings {
    return { ...this.settings };
  }

  async saveSettings(next: Partial<AppSettings>): Promise<AppSettings> {
    this.settings = { ...this.settings, ...next };
    this.guardState.enabled = this.settings.catchup_enabled;
    await this.writeJson(SETTINGS_FILE, this.settings);
    await this.writeJson(GUARD_FILE, this.guardState);
    return this.getSettings();
  }

  getSamples(): PowerSample[] {
    return this.samples;
  }

  getSamplesVersion(): number {
    return this.samplesVersion;
  }

  getSamplesInRange(startTs: number, endTs: number): PowerSample[] {
    const n = this.samples.length;
    if (n === 0 || endTs < startTs) return [];

    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.samples[mid].ts < startTs) lo = mid + 1;
      else hi = mid;
    }
    const startIdx = lo;

    hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.samples[mid].ts <= endTs) lo = mid + 1;
      else hi = mid;
    }
    const endIdx = lo;

    return startIdx < endIdx ? this.samples.slice(startIdx, endIdx) : [];
  }

  getOldestSampleTs(): number | null {
    return this.samples.length > 0 ? this.samples[0].ts : null;
  }

  addSample(sample: PowerSample): void {
    const len = this.samples.length;
    if (len === 0 || sample.ts >= this.samples[len - 1].ts) {
      this.samples.push(sample);
    } else {
      let lo = 0;
      let hi = len;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.samples[mid].ts <= sample.ts) lo = mid + 1;
        else hi = mid;
      }
      this.samples.splice(lo, 0, sample);
    }
    this.samplesVersion += 1;
    if (this.samples.length > 48_000) {
      this.cleanupOld(365);
    }
    this.scheduleHistoryFlush();
  }

  async clearPowerHistory(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.samples = [];
    this.samplesDirty = false;
    this.samplesVersion += 1;
    await this.writeJson(HISTORY_FILE, this.samples, true);
  }

  cleanupOld(maxAgeDays = 365): void {
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoff = nowSec - Math.min(maxAgeDays * 86400, MAX_AGE_SECONDS);
    const recentCutoff = nowSec - 86400;        // < 24h: full 5s resolution
    const monthCutoff = nowSec - 30 * 86400;    // 1..30d: 5-min averaged buckets; 30..365d: 30-min averaged buckets

    const kept: PowerSample[] = [];
    let pendingBucket: {
      bucketId: number;
      bucketSec: number;
      count: number;
      powerSum: number;
      voltageSum: number;
      currentSum: number;
      onCount: number;
      onlineCount: number;
    } | null = null;

    const flushBucket = () => {
      if (!pendingBucket || pendingBucket.count === 0) return;
      const b = pendingBucket;
      kept.push({
        ts: b.bucketId * b.bucketSec,
        powerW: Number((b.powerSum / b.count).toFixed(2)),
        switchOn: b.onCount * 2 >= b.count,
        voltageV: Number((b.voltageSum / b.count).toFixed(1)),
        currentA: Number((b.currentSum / b.count).toFixed(3)),
        online: b.onlineCount > 0,
      });
      pendingBucket = null;
    };

    for (const s of this.samples) {
      if (s.ts < cutoff) continue;
      if (s.ts >= recentCutoff) {
        flushBucket();
        kept.push(s);
        continue;
      }

      const bucketSec = s.ts >= monthCutoff ? 300 : 1800;
      const bucketId = Math.floor(s.ts / bucketSec);

      if (pendingBucket && (pendingBucket.bucketId !== bucketId || pendingBucket.bucketSec !== bucketSec)) {
        flushBucket();
      }

      if (!pendingBucket) {
        pendingBucket = {
          bucketId,
          bucketSec,
          count: 1,
          powerSum: s.powerW,
          voltageSum: s.voltageV,
          currentSum: s.currentA,
          onCount: s.switchOn ? 1 : 0,
          onlineCount: s.online ? 1 : 0,
        };
      } else {
        pendingBucket.count += 1;
        pendingBucket.powerSum += s.powerW;
        pendingBucket.voltageSum += s.voltageV;
        pendingBucket.currentSum += s.currentA;
        pendingBucket.onCount += s.switchOn ? 1 : 0;
        pendingBucket.onlineCount += s.online ? 1 : 0;
      }
    }

    flushBucket();
    this.samples = kept;
  }

  getGuardState(): GuardState {
    return this.guardState;
  }

  async saveGuardState(state: GuardState): Promise<void> {
    this.guardState = state;
    await this.writeJson(GUARD_FILE, state);
  }

  getGuardLogs(): GuardLogEntry[] {
    return this.guardLogs;
  }

  async appendGuardLog(entry: Omit<GuardLogEntry, 'id'>): Promise<GuardLogEntry> {
    const full: GuardLogEntry = {
      ...entry,
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    };
    this.guardLogs = [full, ...this.guardLogs].slice(0, MAX_GUARD_LOGS);
    await this.writeJson(GUARD_LOG_FILE, this.guardLogs);
    return full;
  }

  async clearGuardLogs(): Promise<void> {
    this.guardLogs = [];
    await this.writeJson(GUARD_LOG_FILE, this.guardLogs);
  }

  getCachedCloudTimers(): ScheduleTimer[] {
    return [...this.cachedCloudTimers];
  }

  async saveCachedCloudTimers(timers: ScheduleTimer[]): Promise<void> {
    this.cachedCloudTimers = [...timers];
    await this.writeJson(CACHED_TIMERS_FILE, this.cachedCloudTimers);
  }
}
