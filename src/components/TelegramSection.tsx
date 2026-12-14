import { useEffect, useState } from 'react';
import { Eye, EyeOff, HelpCircle, Save, Send } from 'lucide-react';
import { UI_COPY } from '../core/i18n';
import type { ClientSettingsView } from '../types';

interface TelegramSectionProps {
  settings: ClientSettingsView;
  onSave: (patch: {
    telegram_token?: string;
    telegram_chat_id?: string;
    telegram_enabled?: boolean;
    notify_on_status_change?: boolean;
  }) => Promise<void>;
  onTest: (token: string, chatId: string) => Promise<{ ok: boolean; error?: string }>;
}

export function TelegramSection({ settings, onSave, onTest }: TelegramSectionProps) {
  const lang = settings.language || 'en';
  const t = UI_COPY[lang].telegram;

  const [token, setToken] = useState(settings.telegram_token_masked || '');
  const [chatId, setChatId] = useState(settings.telegram_chat_id || '');
  const [enabled, setEnabled] = useState(settings.telegram_enabled);
  const [notifyStatus, setNotifyStatus] = useState(settings.notify_on_status_change);
  const [dirty, setDirty] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (dirty) return;
    setToken(settings.telegram_token_masked || '');
    setChatId(settings.telegram_chat_id || '');
    setEnabled(settings.telegram_enabled);
    setNotifyStatus(settings.notify_on_status_change);
  }, [settings, dirty]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const hasToken = Boolean(token.trim()) || settings.has_telegram_token;
    if (enabled && (!hasToken || !chatId.trim())) {
      setFeedback({
        type: 'warn',
        text: t.warnMissingForEnable,
      });
      return;
    }

    setSaving(true);
    try {
      await onSave({
        telegram_token: token.trim(),
        telegram_chat_id: chatId.trim(),
        telegram_enabled: enabled,
        notify_on_status_change: notifyStatus,
      });
      setDirty(false);
      setFeedback({ type: 'ok', text: t.savedOk });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setFeedback(null);
    const hasToken = Boolean(token.trim()) || settings.has_telegram_token;
    if (!hasToken || !chatId.trim()) {
      setFeedback({ type: 'warn', text: t.warnMissingForTest });
      return;
    }

    setTesting(true);
    const res = await onTest(token.trim(), chatId.trim());
    setTesting(false);
    if (res.ok) {
      setFeedback({ type: 'ok', text: t.testOk });
    } else {
      setFeedback({
        type: 'err',
        text: `${t.testErrPrefix} ${res.error || t.testErrFallback}.`,
      });
    }
  };

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800/90 dark:bg-[#111827] dark:shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {t.title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t.hint}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowHelp((prev) => !prev)}
          aria-expanded={showHelp}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-slate-100"
        >
          <HelpCircle className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <span>{showHelp ? t.hideHelp : t.showHelp}</span>
        </button>
      </div>

      {showHelp && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-300">
          <ol className="list-decimal space-y-1.5 pl-4">
            <li>{t.help1}</li>
            <li>{t.help2}</li>
            <li>{t.help3}</li>
            <li>{t.help4}</li>
          </ol>
        </div>
      )}

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tg-token" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.tokenLabel}
            </label>
            <div className="relative mt-1.5">
              <input
                id="tg-token"
                type={showToken ? 'text' : 'password'}
                value={token}
                onChange={(e) => {
                  setToken(e.target.value);
                  setDirty(true);
                }}
                onFocus={() => {
                  if (token.startsWith('••••')) {
                    setToken('');
                    setDirty(true);
                  }
                }}
                placeholder="123456789:AAH-xxxxxxxx..."
                className="w-full rounded-lg border border-slate-300 bg-slate-50 py-2 pr-10 pl-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? t.hideToken : t.showToken}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="tg-chat-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t.chatIdLabel}
            </label>
            <input
              id="tg-chat-id"
              type="text"
              value={chatId}
              onChange={(e) => {
                setChatId(e.target.value);
                setDirty(true);
              }}
              placeholder="123456789"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-1">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setDirty(true);
              }}
              className="h-4 w-4 rounded border-slate-300 bg-slate-50 text-sky-600 focus:ring-sky-500 dark:border-slate-600 dark:bg-[#0B0F17] dark:text-sky-500"
            />
            <span>{t.enableCheck}</span>
          </label>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={notifyStatus}
              onChange={(e) => {
                setNotifyStatus(e.target.checked);
                setDirty(true);
              }}
              className="h-4 w-4 rounded border-slate-300 bg-slate-50 text-sky-600 focus:ring-sky-500 dark:border-slate-600 dark:bg-[#0B0F17] dark:text-sky-500"
            />
            <span>{t.statusCheck}</span>
          </label>
        </div>

        {feedback && (
          <div
            role="status"
            className={`text-xs font-medium ${
              feedback.type === 'ok'
                ? 'text-emerald-600 dark:text-emerald-400'
                : feedback.type === 'warn'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>{saving ? t.saving : t.saveBtn}</span>
          </button>

          <button
            type="button"
            disabled={testing}
            onClick={() => void handleTest()}
            className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800/80"
          >
            <Send className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>{testing ? t.testing : t.testBtn}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
