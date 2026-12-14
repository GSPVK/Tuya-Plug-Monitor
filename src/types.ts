import type { AppLanguage, AppTheme, BackgroundFit, BackgroundPosition } from './core/i18n';
import type {
  BreakdownGranularity,
  PeriodBreakdownRow,
  PowerBucket,
  PowerStats,
} from './core/powerAnalytics';
import type { GuardLogEntry, GuardState, ScheduleTimer } from './core/scheduleGuard';

export type TabId = 'dashboard' | 'schedule' | 'guard' | 'settings';

export type TuyaRegion = 'eu' | 'us' | 'cn' | 'in';

export interface PlugStatus {
  online: boolean;
  switch_1: boolean | null;
  cur_power: number;
  cur_voltage: number;
  cur_current: number;
  error: string | null;
}

export interface ClientSettingsView {
  api_key: string;
  has_api_secret: boolean;
  api_secret_masked: string;
  device_id: string;
  region: TuyaRegion;
  timezone: string;
  language: AppLanguage;
  theme: AppTheme;
  tariff_per_kwh: number;
  currency: string;
  has_telegram_token: boolean;
  telegram_token_masked: string;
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
  background_url: string | null;
  available_backgrounds: string[];
  uploaded_backgrounds: string[];
}

export interface SnapshotWindow {
  startTs: number;
  endTs: number;
  isLive: boolean;
  oldestTs: number | null;
}

export interface DashboardSnapshot {
  tuyaReady: boolean;
  status: PlugStatus;
  timers: ScheduleTimer[];
  guard: GuardState;
  guardLogs: GuardLogEntry[];
  chart: PowerBucket[];
  stats: PowerStats;
  window: SnapshotWindow;
  breakdown: PeriodBreakdownRow[];
  breakdownGranularity: BreakdownGranularity;
  settings: ClientSettingsView;
}
