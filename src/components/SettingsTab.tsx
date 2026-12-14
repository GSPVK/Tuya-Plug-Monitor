import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Image as ImageIcon, Moon, RefreshCw, Save, Sun, Trash2, Upload } from 'lucide-react';
import {
  UI_COPY,
  type AppLanguage,
  type AppTheme,
  type BackgroundFit,
  type BackgroundPosition,
} from '../core/i18n';
import type { ClientSettingsView, TuyaRegion } from '../types';
import { TelegramSection } from './TelegramSection';

interface SettingsTabProps {
  settings: ClientSettingsView;
  tuyaReady: boolean;
  onSave: (patch: {
    api_key?: string;
    api_secret?: string;
    device_id?: string;
    region?: TuyaRegion;
    timezone?: string;
    language?: AppLanguage;
    theme?: AppTheme;
    tariff_per_kwh?: number;
    currency?: string;
    telegram_token?: string;
    telegram_chat_id?: string;
    telegram_enabled?: boolean;
    notify_on_status_change?: boolean;
    catchup_window_minutes?: number;
    verification_delay_minutes?: number;
    poll_interval_seconds?: number;
    background_image?: string;
    background_opacity?: number;
    background_fit?: BackgroundFit;
    background_position?: BackgroundPosition;
  }) => Promise<void>;
  onTestTelegram: (token: string, chatId: string) => Promise<{ ok: boolean; error?: string }>;
  onClearHistory: () => Promise<void>;
  onRescanBackgrounds: () => Promise<void>;
  onUploadBackground: (file: File) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBackground: (filename: string) => Promise<boolean>;
}

const REGIONS: Array<{ value: TuyaRegion; label: string }> = [
  { value: 'eu', label: 'Europe (eu)' },
  { value: 'us', label: 'Americas (us)' },
  { value: 'cn', label: 'China (cn)' },
  { value: 'in', label: 'India (in)' },
];

const TIMEZONES = [
  'Europe/Moscow',
  'Europe/Kaliningrad',
  'Asia/Yekaterinburg',
  'Asia/Novosibirsk',
  'Asia/Vladivostok',
  'Europe/Kyiv',
  'Europe/Minsk',
  'Asia/Almaty',
  'UTC',
];

const CURRENCIES = ['₽', '₸', 'BYN', '₴', '$', '€'];

const CARD_CLS =
  'rounded-xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none';
const INPUT_CLS =
  'w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:placeholder:text-slate-500';

export function SettingsTab({
  settings,
  tuyaReady,
  onSave,
  onTestTelegram,
  onClearHistory,
  onRescanBackgrounds,
  onUploadBackground,
  onDeleteBackground,
}: SettingsTabProps) {
  const lang = settings.language || 'en';
  const currentTheme: AppTheme = settings.theme === 'light' ? 'light' : 'dark';
  const t = UI_COPY[lang].settings;

  const [apiKey, setApiKey] = useState(settings.api_key || '');
  const [apiSecret, setApiSecret] = useState(settings.api_secret_masked || '');
  const [deviceId, setDeviceId] = useState(settings.device_id || '');
  const [region, setRegion] = useState<TuyaRegion>(settings.region || 'eu');
  const [timezone, setTimezone] = useState(settings.timezone || 'Europe/Moscow');
  const [catchupMin, setCatchupMin] = useState(String(settings.catchup_window_minutes || 120));
  const [delayMin, setDelayMin] = useState(String(settings.verification_delay_minutes ?? 1));
  const [pollIntervalSec, setPollIntervalSec] = useState(String(settings.poll_interval_seconds ?? 5));
  const [dirtyTuya, setDirtyTuya] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [savingTuya, setSavingTuya] = useState(false);
  const [tuyaFeedback, setTuyaFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [tariff, setTariff] = useState(String(settings.tariff_per_kwh ?? 6.0));
  const [currency, setCurrency] = useState(settings.currency || '₽');
  const [dirtyTariff, setDirtyTariff] = useState(false);
  const [savingTariff, setSavingTariff] = useState(false);
  const [tariffFeedback, setTariffFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [langSaving, setLangSaving] = useState(false);
  const [themeSaving, setThemeSaving] = useState(false);
  const [appearanceMsg, setAppearanceMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [bgOpacity, setBgOpacity] = useState(settings.background_opacity ?? 82);
  const [bgSaving, setBgSaving] = useState(false);
  const [bgUploading, setBgUploading] = useState(false);
  const [bgRescanning, setBgRescanning] = useState(false);
  const [bgFeedback, setBgFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [historyClearedMsg, setHistoryClearedMsg] = useState<string | null>(null);

  // Sync incoming server changes ONLY when user is not actively editing that section
  useEffect(() => {
    if (!dirtyTuya) {
      setApiKey(settings.api_key || '');
      setApiSecret(settings.api_secret_masked || '');
      setDeviceId(settings.device_id || '');
      setRegion(settings.region || 'eu');
      setTimezone(settings.timezone || 'Europe/Moscow');
      setCatchupMin(String(settings.catchup_window_minutes || 120));
      setDelayMin(String(settings.verification_delay_minutes ?? 1));
      setPollIntervalSec(String(settings.poll_interval_seconds ?? 5));
    }
  }, [settings, dirtyTuya]);

  useEffect(() => {
    setBgOpacity(settings.background_opacity ?? 82);
  }, [settings.background_opacity]);

  useEffect(() => {
    if (!dirtyTariff) {
      setTariff(String(settings.tariff_per_kwh ?? 6.0));
      setCurrency(settings.currency || '₽');
    }
  }, [settings, dirtyTariff]);

  const handleLanguageChange = async (nextLang: AppLanguage) => {
    setLangSaving(true);
    setAppearanceMsg(null);
    try {
      await onSave({ language: nextLang });
      setAppearanceMsg(UI_COPY[nextLang].settings.langSaved);
    } finally {
      setLangSaving(false);
    }
  };

  const handleThemeChange = async (nextTheme: AppTheme) => {
    if (nextTheme === currentTheme) return;
    setThemeSaving(true);
    setAppearanceMsg(null);
    try {
      await onSave({ theme: nextTheme });
      setAppearanceMsg(t.themeSaved);
    } finally {
      setThemeSaving(false);
    }
  };

  const handleSubmitTuya = async (e: React.FormEvent) => {
    e.preventDefault();
    setTuyaFeedback(null);

    const hasSecret = Boolean(apiSecret.trim()) || settings.has_api_secret;
    if (!apiKey.trim() || !hasSecret || !deviceId.trim()) {
      setTuyaFeedback({
        type: 'err',
        text: t.tuyaValidationErr,
      });
      return;
    }

    setSavingTuya(true);
    try {
      const parsedDelay = Number(delayMin.replace(',', '.'));
      const parsedPoll = Math.round(Number(pollIntervalSec));
      await onSave({
        api_key: apiKey.trim(),
        api_secret: apiSecret.trim(),
        device_id: deviceId.trim(),
        region,
        timezone,
        catchup_window_minutes: Number(catchupMin) || 120,
        verification_delay_minutes:
          Number.isFinite(parsedDelay) && parsedDelay >= 0 && parsedDelay <= 60 ? parsedDelay : 1,
        poll_interval_seconds:
          Number.isFinite(parsedPoll) && parsedPoll >= 5 && parsedPoll <= 300 ? parsedPoll : 5,
      });
      setDirtyTuya(false);
      setTuyaFeedback({
        type: 'ok',
        text: t.tuyaSavedOk,
      });
    } finally {
      setSavingTuya(false);
    }
  };

  const handleBackgroundImageChange = async (value: string) => {
    setBgSaving(true);
    setBgFeedback(null);
    try {
      await onSave({ background_image: value });
      setBgFeedback({ type: 'ok', text: t.bgSavedOk });
    } finally {
      setBgSaving(false);
    }
  };

  const handleBackgroundFitChange = async (fit: BackgroundFit) => {
    setBgSaving(true);
    setBgFeedback(null);
    try {
      await onSave({ background_fit: fit });
      setBgFeedback({ type: 'ok', text: t.bgSavedOk });
    } finally {
      setBgSaving(false);
    }
  };

  const handleBackgroundPositionChange = async (position: BackgroundPosition) => {
    setBgSaving(true);
    setBgFeedback(null);
    try {
      await onSave({ background_position: position });
      setBgFeedback({ type: 'ok', text: t.bgSavedOk });
    } finally {
      setBgSaving(false);
    }
  };

  const handleBackgroundOpacityCommit = async (nextVal: number) => {
    setBgSaving(true);
    setBgFeedback(null);
    try {
      await onSave({ background_opacity: nextVal });
      setBgFeedback({ type: 'ok', text: t.bgSavedOk });
    } finally {
      setBgSaving(false);
    }
  };

  const handleRescanBackgrounds = async () => {
    setBgRescanning(true);
    try {
      await onRescanBackgrounds();
    } finally {
      setBgRescanning(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBgUploading(true);
    setBgFeedback(null);
    try {
      const res = await onUploadBackground(file);
      if (res.ok) {
        setBgFeedback({ type: 'ok', text: t.bgUploadOk });
      } else {
        setBgFeedback({ type: 'err', text: res.error || t.bgUploadErr });
      }
    } finally {
      setBgUploading(false);
    }
  };

  const handleDeleteUploaded = async (filename: string) => {
    setBgSaving(true);
    setBgFeedback(null);
    try {
      const ok = await onDeleteBackground(filename);
      if (ok) {
        setBgFeedback({ type: 'ok', text: t.bgDeletedOk });
      }
    } finally {
      setBgSaving(false);
    }
  };

  const handleSubmitTariff = async (e: React.FormEvent) => {
    e.preventDefault();
    setTariffFeedback(null);

    const normalized = Number(tariff.replace(',', '.'));
    if (!Number.isFinite(normalized) || normalized < 0 || normalized > 10000) {
      setTariffFeedback({
        type: 'err',
        text: t.tariffErr,
      });
      return;
    }

    setSavingTariff(true);
    try {
      await onSave({
        tariff_per_kwh: normalized,
        currency,
      });
      setDirtyTariff(false);
      setTariffFeedback({
        type: 'ok',
        text: t.tariffSavedOk,
      });
    } finally {
      setSavingTariff(false);
    }
  };

  const handleClearHistory = async () => {
    setClearingHistory(true);
    setHistoryClearedMsg(null);
    try {
      await onClearHistory();
      setConfirmClearHistory(false);
      setHistoryClearedMsg(t.historyCleared);
    } finally {
      setClearingHistory(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 0. Language & Theme Switcher */}
      <section className={CARD_CLS}>
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.langTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t.langHint}
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.themeLabel}
            </span>
            <div
              className="mt-1.5 inline-flex w-full rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-[#0B0F17]"
              role="group"
              aria-label={t.themeLabel}
            >
              <button
                id="theme-dark"
                type="button"
                disabled={themeSaving}
                aria-pressed={currentTheme === 'dark'}
                onClick={() => void handleThemeChange('dark')}
                className={`inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  currentTheme === 'dark'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-sky-500/20 dark:text-sky-300 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.themeDark}</span>
              </button>

              <button
                id="theme-light"
                type="button"
                disabled={themeSaving}
                aria-pressed={currentTheme === 'light'}
                onClick={() => void handleThemeChange('light')}
                className={`inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                  currentTheme === 'light'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-sky-500/20 dark:text-sky-300 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.themeLight}</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="sys-language" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.langLabel}
            </label>
            <select
              id="sys-language"
              disabled={langSaving}
              value={lang}
              onChange={(e) => void handleLanguageChange(e.target.value as AppLanguage)}
              className={`mt-1.5 ${INPUT_CLS} disabled:opacity-50`}
            >
              <option value="en">English</option>
              <option value="ru">Русский</option>
            </select>
          </div>
        </div>

        {appearanceMsg && (
          <p className="mt-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-400" role="status">
            {appearanceMsg}
          </p>
        )}
      </section>

      {/* 1. Tuya Cloud & System */}
      <section className={CARD_CLS}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.tuyaTitle}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {t.tuyaHint}
            </p>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {t.keyStatus}{' '}
            <strong className={tuyaReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
              {tuyaReady ? t.keysConfigured : t.keysMissing}
            </strong>
          </div>
        </div>

        <form onSubmit={handleSubmitTuya} className="mt-5 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tuya-api-key" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.apiKeyLabel}
              </label>
              <input
                id="tuya-api-key"
                type="text"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setDirtyTuya(true);
                }}
                placeholder={t.apiKeyPlaceholder}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>

            <div>
              <label htmlFor="tuya-api-secret" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.apiSecretLabel}
              </label>
              <div className="relative mt-1.5">
                <input
                  id="tuya-api-secret"
                  type={showSecret ? 'text' : 'password'}
                  value={apiSecret}
                  onChange={(e) => {
                    setApiSecret(e.target.value);
                    setDirtyTuya(true);
                  }}
                  onFocus={() => {
                    if (apiSecret.startsWith('••••')) {
                      setApiSecret('');
                      setDirtyTuya(true);
                    }
                  }}
                  placeholder={t.apiSecretPlaceholder}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pr-10 pl-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:placeholder:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? t.hideSecret : t.showSecret}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                >
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="tuya-device-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.deviceIdLabel}
              </label>
              <input
                id="tuya-device-id"
                type="text"
                value={deviceId}
                onChange={(e) => {
                  setDeviceId(e.target.value);
                  setDirtyTuya(true);
                }}
                placeholder={t.deviceIdPlaceholder}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>

            <div>
              <label htmlFor="tuya-region" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.regionLabel}
              </label>
              <select
                id="tuya-region"
                value={region}
                onChange={(e) => {
                  setRegion(e.target.value as TuyaRegion);
                  setDirtyTuya(true);
                }}
                className={`mt-1.5 ${INPUT_CLS}`}
              >
                {REGIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sys-timezone" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.timezoneLabel}
              </label>
              <select
                id="sys-timezone"
                value={timezone}
                onChange={(e) => {
                  setTimezone(e.target.value);
                  setDirtyTuya(true);
                }}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="sys-catchup-window" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.catchupLabel}
              </label>
              <input
                id="sys-catchup-window"
                type="number"
                min={5}
                max={720}
                value={catchupMin}
                onChange={(e) => {
                  setCatchupMin(e.target.value);
                  setDirtyTuya(true);
                }}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>

            <div>
              <label htmlFor="sys-guard-delay" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.delayLabel}
              </label>
              <input
                id="sys-guard-delay"
                type="number"
                min={0}
                max={60}
                step="0.5"
                value={delayMin}
                onChange={(e) => {
                  setDelayMin(e.target.value);
                  setDirtyTuya(true);
                }}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>

            <div>
              <label htmlFor="sys-poll-interval" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.pollIntervalLabel}
              </label>
              <input
                id="sys-poll-interval"
                type="number"
                min={5}
                max={300}
                step={1}
                value={pollIntervalSec}
                onChange={(e) => {
                  setPollIntervalSec(e.target.value);
                  setDirtyTuya(true);
                }}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>
          </div>

          {tuyaFeedback && (
            <div
              role="status"
              className={`text-xs font-medium ${
                tuyaFeedback.type === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {tuyaFeedback.text}
            </div>
          )}

          <div>
            <button
              type="submit"
              disabled={savingTuya}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>{savingTuya ? t.saving : t.saveApplyBtn}</span>
            </button>
          </div>
        </form>
      </section>

      {/* 2. Electricity Tariff */}
      <section className={CARD_CLS}>
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.tariffTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t.tariffHint}
          </p>
        </div>

        <form onSubmit={handleSubmitTariff} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="sys-tariff" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.tariffPriceLabel}
              </label>
              <input
                id="sys-tariff"
                type="number"
                step="0.01"
                min={0}
                max={10000}
                value={tariff}
                onChange={(e) => {
                  setTariff(e.target.value);
                  setDirtyTariff(true);
                }}
                placeholder="6.00"
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              />
            </div>

            <div>
              <label htmlFor="sys-currency" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.currencyLabel}
              </label>
              <select
                id="sys-currency"
                value={currency}
                onChange={(e) => {
                  setCurrency(e.target.value);
                  setDirtyTariff(true);
                }}
                className={`mt-1.5 font-mono ${INPUT_CLS}`}
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tariffFeedback && (
            <div
              role="status"
              className={`text-xs font-medium ${
                tariffFeedback.type === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {tariffFeedback.text}
            </div>
          )}

          <div>
            <button
              type="submit"
              disabled={savingTariff}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>{savingTariff ? t.saving : t.saveTariffBtn}</span>
            </button>
          </div>
        </form>
      </section>

      {/* 3. Telegram Notifications Block */}
      <TelegramSection settings={settings} onSave={onSave} onTest={onTestTelegram} />

      {/* 4. Custom Background Image */}
      <section className={CARD_CLS}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              <ImageIcon className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>{t.bgTitle}</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{t.bgHint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              id="sys-bg-upload"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif,.jpg,.jpeg,.png,.webp,.gif,.avif"
              onChange={(e) => void handleUploadFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={bgUploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bgUploading ? t.bgUploading : t.bgUploadBtn}</span>
            </button>
            <button
              type="button"
              disabled={bgRescanning}
              onClick={() => void handleRescanBackgrounds()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/70"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bgRescanning ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{t.bgRefreshBtn}</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="sys-bg-image" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.bgModeLabel}
            </label>
            <select
              id="sys-bg-image"
              disabled={bgSaving}
              value={settings.background_image && settings.background_image !== 'auto' ? settings.background_image : 'none'}
              onChange={(e) => void handleBackgroundImageChange(e.target.value)}
              className={`mt-1.5 ${INPUT_CLS} disabled:opacity-50`}
            >
              <option value="none">{t.bgNoneOption}</option>
              {settings.available_backgrounds.map((file) => (
                <option key={file} value={file}>
                  {file}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
              <label htmlFor="sys-bg-opacity">{t.bgOpacityLabel}</label>
              <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">{bgOpacity}%</span>
            </div>
            <input
              id="sys-bg-opacity"
              type="range"
              min={0}
              max={99}
              step={1}
              value={bgOpacity}
              onChange={(e) => setBgOpacity(Number(e.target.value))}
              onMouseUp={(e) => void handleBackgroundOpacityCommit(Number((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => void handleBackgroundOpacityCommit(Number((e.target as HTMLInputElement).value))}
              onKeyUp={(e) => void handleBackgroundOpacityCommit(Number((e.target as HTMLInputElement).value))}
              className="mt-3 w-full accent-sky-600 dark:accent-sky-500"
            />
          </div>

          <div>
            <label htmlFor="sys-bg-fit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.bgFitLabel}
            </label>
            <select
              id="sys-bg-fit"
              disabled={bgSaving}
              value={settings.background_fit || 'cover'}
              onChange={(e) => void handleBackgroundFitChange(e.target.value as BackgroundFit)}
              className={`mt-1.5 ${INPUT_CLS} disabled:opacity-50`}
            >
              <option value="cover">{t.bgFitCover}</option>
              <option value="contain">{t.bgFitContain}</option>
              <option value="repeat">{t.bgFitRepeat}</option>
            </select>
          </div>

          <div>
            <label htmlFor="sys-bg-position" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.bgPosLabel}
            </label>
            <select
              id="sys-bg-position"
              disabled={bgSaving}
              value={settings.background_position || 'center'}
              onChange={(e) => void handleBackgroundPositionChange(e.target.value as BackgroundPosition)}
              className={`mt-1.5 ${INPUT_CLS} disabled:opacity-50`}
            >
              <option value="center">{t.bgPosCenter}</option>
              <option value="top">{t.bgPosTop}</option>
              <option value="bottom">{t.bgPosBottom}</option>
              <option value="left">{t.bgPosLeft}</option>
              <option value="right">{t.bgPosRight}</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          {settings.available_backgrounds.length === 0 ? (
            <span>{t.bgNoFilesHint}</span>
          ) : (
            <>
              <span>{t.bgFoundHint}</span>
              {settings.available_backgrounds.map((file) => {
                const isUploaded = settings.uploaded_backgrounds.includes(file);
                const isSelected = settings.background_image === file;
                return (
                  <span
                    key={file}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                      isSelected
                        ? 'border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                        : 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleBackgroundImageChange(file)}
                      className="hover:underline"
                    >
                      {file}
                    </button>
                    {isUploaded && (
                      <button
                        type="button"
                        disabled={bgSaving}
                        onClick={() => void handleDeleteUploaded(file)}
                        aria-label={`${t.bgDeleteBtn}: ${file}`}
                        title={t.bgDeleteBtn}
                        className="ml-0.5 rounded p-0.5 text-slate-400 transition-colors hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                );
              })}
            </>
          )}
        </div>

        {bgFeedback && (
          <p
            className={`mt-2 text-xs font-medium ${
              bgFeedback.type === 'ok'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
            role="status"
          >
            {bgFeedback.text}
          </p>
        )}
      </section>

      {/* 5. Power History Cleanup */}
      <section className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-center ${CARD_CLS}`}>
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.historyTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t.historyHint}
          </p>
          {historyClearedMsg && (
            <p className="mt-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400" role="status">
              {historyClearedMsg}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!confirmClearHistory ? (
            <button
              type="button"
              onClick={() => setConfirmClearHistory(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-rose-500/50 hover:text-rose-600 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300 dark:hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.clearHistoryBtn}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={clearingHistory}
                onClick={() => void handleClearHistory()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-50"
              >
                <span>{clearingHistory ? t.deleting : t.confirmClearBtn}</span>
              </button>
              <button
                type="button"
                disabled={clearingHistory}
                onClick={() => setConfirmClearHistory(false)}
                className="inline-flex items-center whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {t.cancelBtn}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
