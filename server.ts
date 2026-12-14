import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  deleteUploadedBackground,
  isValidImageFilename,
  resolveBackgroundImageSync,
  saveUploadedBackground,
} from './server/background.ts';
import { PlugMonitorEngine } from './server/engine.ts';
import { LocalStore } from './server/storage.ts';
import {
  VALID_BG_FITS,
  VALID_BG_POSITIONS,
  VALID_LANGUAGES,
  VALID_THEMES,
  type AppLanguage,
  type AppTheme,
  type BackgroundFit,
  type BackgroundPosition,
} from './src/core/i18n.ts';
import type { BreakdownGranularity } from './src/core/powerAnalytics.ts';
import type { TuyaRegion } from './server/tuyaClient.ts';

const PORT = Number(process.env.PORT) || 3000;
const VALID_REGIONS = new Set<TuyaRegion>(['eu', 'us', 'cn', 'in']);
const VALID_GRANULARITIES = new Set<BreakdownGranularity>(['hour', 'day', 'week', 'month']);
const VALID_CURRENCIES = new Set(['₽', '₸', 'BYN', '₴', '$', '€']);

process.on('unhandledRejection', (reason) => {
  console.error('[process] unhandledRejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[process] uncaughtException:', err);
});

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

function parseRangeParam(raw: unknown): number {
  const n = Number(raw ?? 86400);
  return Number.isFinite(n) && n >= 300 && n <= 365 * 86400 ? n : 86400;
}

function parseEndParam(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

function parseGranularityParam(raw: unknown): BreakdownGranularity {
  if (typeof raw === 'string' && VALID_GRANULARITIES.has(raw as BreakdownGranularity)) {
    return raw as BreakdownGranularity;
  }
  return 'day';
}

async function bootstrap() {
  const store = new LocalStore();
  await store.init();

  const engine = new PlugMonitorEngine(store);
  await engine.start();

  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Real-time Server-Sent Events stream for instant multi-device sync (PC + Phone)
  app.get('/api/events', (req, res) => {
    const range = parseRangeParam(req.query.range);
    const end = parseEndParam(req.query.end);
    const granularity = parseGranularityParam(req.query.granularity);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = () => {
      try {
        const payload = JSON.stringify(engine.getDashboardSnapshot(range, end, granularity));
        res.write(`event: snapshot\ndata: ${payload}\n\n`);
      } catch {
        // client disconnected
      }
    };

    sendSnapshot();
    const unsubscribe = engine.subscribe(sendSnapshot);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        // ignore
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  });

  // Instant snapshot endpoint — returns cached status, chart, timers, guard state in <5ms
  app.get('/api/snapshot', (req, res) => {
    const range = parseRangeParam(req.query.range);
    const end = parseEndParam(req.query.end);
    const granularity = parseGranularityParam(req.query.granularity);
    res.json(engine.getDashboardSnapshot(range, end, granularity));
  });

  app.get(
    '/api/background',
    asyncHandler(async (_req, res) => {
      const bg = resolveBackgroundImageSync(store.getSettings().background_image);
      if (!bg) {
        res.status(404).end();
        return;
      }
      const data = await fs.promises.readFile(bg.filePath);
      res.setHeader('Content-Type', bg.mimeType);
      res.setHeader('Cache-Control', 'no-cache');
      res.send(data);
    })
  );

  app.post(
    '/api/background/upload',
    express.raw({ limit: '16mb', type: ['image/*', 'application/octet-stream'] }),
    asyncHandler(async (req, res) => {
      const headerName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : '';
      let rawFilename = 'background';
      if (headerName) {
        try {
          rawFilename = decodeURIComponent(headerName);
        } catch {
          rawFilename = headerName;
        }
      }
      const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const saved = await saveUploadedBackground(rawFilename, bodyBuf);
      if (!saved.ok) {
        res.status(400).json({ success: false, error: saved.error });
        return;
      }
      await engine.applyBackgroundSetting(saved.filename);
      res.json({
        success: true,
        filename: saved.filename,
        snapshot: engine.getDashboardSnapshot(),
      });
    })
  );

  app.delete(
    '/api/background/:filename',
    asyncHandler(async (req, res) => {
      const filename = String(req.params.filename || '');
      const deleted = await deleteUploadedBackground(filename);
      if (!deleted) {
        res.status(404).json({ success: false, error: 'Background file not found' });
        return;
      }
      const currentBg = store.getSettings().background_image;
      await engine.applyBackgroundSetting(currentBg === filename ? 'none' : undefined);
      res.json({ success: true, snapshot: engine.getDashboardSnapshot() });
    })
  );

  app.post(
    '/api/plug/toggle',
    asyncHandler(async (req, res) => {
      const isRu = store.getSettings().language === 'ru';
      const turnOn = req.body?.turn_on;
      if (typeof turnOn !== 'boolean') {
        res.status(400).json({ success: false, error: isRu ? 'Некорректное значение turn_on' : 'Invalid turn_on value' });
        return;
      }
      const result = await engine.toggleSwitch(turnOn, false);
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json({ success: true, snapshot: engine.getDashboardSnapshot(parseRangeParam(req.query.range)) });
    })
  );

  app.get(
    '/api/timers',
    asyncHandler(async (req, res) => {
      const force = req.query.force === '1';
      const timers = await engine.getTimers(force);
      res.json({ timers });
    })
  );

  app.post(
    '/api/timers',
    asyncHandler(async (req, res) => {
      const isRu = store.getSettings().language === 'ru';
      const { alias_name, time, loops, turn_on } = req.body ?? {};
      if (typeof time !== 'string' || !/^\d{1,2}:\d{2}$/.test(time.trim())) {
        res.status(400).json({ success: false, error: isRu ? 'Укажите время в формате ЧЧ:ММ' : 'Enter time in HH:MM format' });
        return;
      }
      const [hh, mm] = time.trim().split(':').map(Number);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
        res.status(400).json({ success: false, error: isRu ? 'Недопустимое время (00:00–23:59)' : 'Invalid time (00:00–23:59)' });
        return;
      }
      if (typeof loops !== 'string' || !/^[01]{7}$/.test(loops) || loops === '0000000') {
        res.status(400).json({ success: false, error: isRu ? 'Выберите хотя бы один день недели' : 'Select at least one day of the week' });
        return;
      }
      const formattedTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      const result = await engine.addTimer({
        alias_name:
          typeof alias_name === 'string' && alias_name.trim()
            ? alias_name.trim().slice(0, 60)
            : isRu ? 'Новое расписание' : 'New schedule',
        time: formattedTime,
        loops,
        turn_on: Boolean(turn_on),
      });
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json({ success: true, timers: await engine.getTimers(false) });
    })
  );

  app.delete(
    '/api/timers/:id',
    asyncHandler(async (req, res) => {
      const isRu = store.getSettings().language === 'ru';
      const id = String(req.params.id || '');
      if (!id) {
        res.status(400).json({ success: false, error: isRu ? 'Отсутствует ID таймера' : 'Missing timer ID' });
        return;
      }
      const result = await engine.deleteTimer(id);
      if (!result.success) {
        res.status(400).json(result);
        return;
      }
      res.json({ success: true, timers: await engine.getTimers(false) });
    })
  );

  app.post(
    '/api/settings',
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      const patch: Parameters<typeof engine.updateSettings>[0] = {};

      if (typeof body.api_key === 'string') patch.api_key = body.api_key.trim();
      if (typeof body.api_secret === 'string') patch.api_secret = body.api_secret.trim();
      if (typeof body.device_id === 'string') patch.device_id = body.device_id.trim();
      if (typeof body.region === 'string' && VALID_REGIONS.has(body.region as TuyaRegion)) {
        patch.region = body.region as TuyaRegion;
      }
      if (typeof body.timezone === 'string' && body.timezone.trim()) {
        patch.timezone = body.timezone.trim();
      }
      if (typeof body.language === 'string' && VALID_LANGUAGES.has(body.language as AppLanguage)) {
        patch.language = body.language as AppLanguage;
      }
      if (typeof body.theme === 'string' && VALID_THEMES.has(body.theme as AppTheme)) {
        patch.theme = body.theme as AppTheme;
      }
      if (typeof body.tariff_per_kwh === 'number' && Number.isFinite(body.tariff_per_kwh)) {
        patch.tariff_per_kwh = Math.max(0, Math.min(10_000, Number(body.tariff_per_kwh.toFixed(4))));
      }
      if (typeof body.currency === 'string' && VALID_CURRENCIES.has(body.currency.trim())) {
        patch.currency = body.currency.trim();
      }
      if (typeof body.telegram_token === 'string') patch.telegram_token = body.telegram_token.trim();
      if (typeof body.telegram_chat_id === 'string') patch.telegram_chat_id = body.telegram_chat_id.trim();
      if (typeof body.telegram_enabled === 'boolean') patch.telegram_enabled = body.telegram_enabled;
      if (typeof body.notify_on_status_change === 'boolean') {
        patch.notify_on_status_change = body.notify_on_status_change;
      }
      if (typeof body.catchup_enabled === 'boolean') patch.catchup_enabled = body.catchup_enabled;
      if (typeof body.catchup_window_minutes === 'number' && Number.isFinite(body.catchup_window_minutes)) {
        patch.catchup_window_minutes = Math.max(5, Math.min(720, Math.round(body.catchup_window_minutes)));
      }
      if (typeof body.verification_delay_minutes === 'number' && Number.isFinite(body.verification_delay_minutes)) {
        patch.verification_delay_minutes = Math.max(0, Math.min(60, Math.round(body.verification_delay_minutes * 10) / 10));
      }
      if (typeof body.poll_interval_seconds === 'number' && Number.isFinite(body.poll_interval_seconds)) {
        patch.poll_interval_seconds = Math.max(5, Math.min(300, Math.round(body.poll_interval_seconds)));
      }
      if (typeof body.background_image === 'string') {
        const bgVal = body.background_image.trim();
        if (bgVal === 'none' || isValidImageFilename(bgVal)) {
          patch.background_image = bgVal;
        }
      }
      if (typeof body.background_opacity === 'number' && Number.isFinite(body.background_opacity)) {
        patch.background_opacity = Math.max(0, Math.min(99, Math.round(body.background_opacity)));
      }
      if (typeof body.background_fit === 'string' && VALID_BG_FITS.has(body.background_fit as BackgroundFit)) {
        patch.background_fit = body.background_fit as BackgroundFit;
      }
      if (
        typeof body.background_position === 'string' &&
        VALID_BG_POSITIONS.has(body.background_position as BackgroundPosition)
      ) {
        patch.background_position = body.background_position as BackgroundPosition;
      }

      await engine.updateSettings(patch);
      res.json({ success: true, snapshot: engine.getDashboardSnapshot() });
    })
  );

  app.post(
    '/api/telegram/test',
    asyncHandler(async (req, res) => {
      const saved = store.getSettings();
      const isRu = saved.language === 'ru';
      const rawToken = typeof req.body?.telegram_token === 'string' ? req.body.telegram_token.trim() : '';
      const token = rawToken && !rawToken.startsWith('••••') ? rawToken : saved.telegram_token;
      const chatId =
        typeof req.body?.telegram_chat_id === 'string' && req.body.telegram_chat_id.trim()
          ? req.body.telegram_chat_id.trim()
          : saved.telegram_chat_id;

      if (!token || token === '---' || !chatId || chatId === '---') {
        res.status(400).json({
          ok: false,
          error: isRu ? 'Заполните Bot Token и Chat ID перед отправкой теста' : 'Fill in Bot Token and Chat ID before sending a test',
        });
        return;
      }

      const result = await engine.sendTelegramDirect(
        token,
        chatId,
        isRu
          ? '🔔 <b>Тестовое сообщение</b> из Tuya Plug Monitor\nКонтроль расписания готов к работе.'
          : '🔔 <b>Test message</b> from Tuya Plug Monitor\nSchedule guard notifications are ready.'
      );
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/guard/scan-now',
    asyncHandler(async (_req, res) => {
      await engine.executeGuardStep(true);
      res.json({ success: true, snapshot: engine.getDashboardSnapshot() });
    })
  );

  app.post(
    '/api/guard/clear-logs',
    asyncHandler(async (_req, res) => {
      await engine.clearGuardLogs();
      res.json({ success: true, snapshot: engine.getDashboardSnapshot() });
    })
  );

  app.post(
    '/api/history/clear',
    asyncHandler(async (_req, res) => {
      await engine.clearPowerHistory();
      res.json({ success: true, snapshot: engine.getDashboardSnapshot() });
    })
  );

  // Express API error boundary so unexpected failures return JSON instead of crashing
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[express] route error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Внутренняя ошибка сервера',
      });
    }
  });

  // Mount Vite in dev or serve dist/ in production
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tuya Plug Monitor listening on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    engine.stop();
    void store.flushHistoryNow().finally(() => {
      server.close(() => process.exit(0));
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
