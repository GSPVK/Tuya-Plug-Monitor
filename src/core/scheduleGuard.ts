import type { AppLanguage } from './i18n.ts';

export interface TuyaScheduleFunction {
  code: string;
  value: boolean;
}

export interface ScheduleTimer {
  id: string;
  timer_id?: string;
  alias_name: string;
  time: string; // "HH:MM"
  loops: string; // 7 chars: index 0=Sun, 1=Mon..6=Sat; "0000000" means once
  timezone_id?: string;
  functions: TuyaScheduleFunction[];
  enabled?: boolean;
}

export interface PlugSnapshot {
  online: boolean;
  switchOn: boolean | null;
  error?: string | null;
}

export type FailureReason = 'offline' | 'wrong_state' | 'command_failed';

export interface ActiveWatch {
  eventKey: string;
  timerId: string;
  aliasName: string;
  scheduledTime: string;
  scheduledAtMs: number;
  desiredState: boolean;
  startedAtMs: number;
  lastCheckAtMs: number | null;
  nextCheckAtMs: number;
  attempts: number;
  commandRetries: number;
  issueReported: boolean;
  lastFailureReason: FailureReason | null;
}

export type GuardLogLevel = 'info' | 'warning' | 'success' | 'error';

export interface GuardLogEntry {
  id: string;
  ts: number;
  level: GuardLogLevel;
  title: string;
  detail: string;
  telegramSent?: boolean;
}

export interface GuardState {
  enabled: boolean;
  activeWatch: ActiveWatch | null;
  processedEventKeys: string[];
  lastScanAtMs: number | null;
  lastResolvedAtMs: number | null;
  lastResolvedSummary: string | null;
}

export type GuardAction =
  | { type: 'notify_telegram'; text: string; level: GuardLogLevel; title: string; detail: string }
  | { type: 'log_only'; level: GuardLogLevel; title: string; detail: string }
  | { type: 'send_command'; desiredState: boolean; timerId: string; scheduledTime: string; aliasName: string };

export interface TimeParts {
  dateKey: string;       // YYYY-MM-DD
  tuyaWeekday: number;   // 0=Sun .. 6=Sat
  hour: number;
  minute: number;
  second: number;
}

export const SCAN_INTERVAL_MS = 60_000;

export function createInitialGuardState(enabled = true): GuardState {
  return {
    enabled,
    activeWatch: null,
    processedEventKeys: [],
    lastScanAtMs: null,
    lastResolvedAtMs: null,
    lastResolvedSummary: null,
  };
}

/**
 * Extracts calendar date & time components in a specific IANA timezone (e.g. "Europe/Moscow").
 * Falls back cleanly to local runtime timezone if timezone is invalid.
 */
export function getTimePartsInZone(nowMs: number, timeZone = 'Europe/Moscow'): TimeParts {
  const date = new Date(nowMs);
  let partsMap: Record<string, string> = {};
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    for (const part of formatter.formatToParts(date)) {
      partsMap[part.type] = part.value;
    }
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    partsMap = {
      year: String(date.getFullYear()),
      month: pad(date.getMonth() + 1),
      day: pad(date.getDate()),
      weekday: dayNames[date.getDay()],
      hour: pad(date.getHours()),
      minute: pad(date.getMinutes()),
      second: pad(date.getSeconds()),
    };
  }

  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };

  let hour = Number(partsMap.hour ?? 0);
  if (hour === 24) hour = 0;

  return {
    dateKey: `${partsMap.year}-${partsMap.month}-${partsMap.day}`,
    tuyaWeekday: weekdayMap[partsMap.weekday ?? 'Sun'] ?? date.getDay(),
    hour,
    minute: Number(partsMap.minute ?? 0),
    second: Number(partsMap.second ?? 0),
  };
}

/**
 * Converts JS Date weekday (0=Sun..6=Sat) or UI weekday (0=Mon..6=Sun) to Tuya loops index (0=Sun..6=Sat).
 */
export function uiWeekdayToTuyaIndex(uiIndex: number): number {
  return (uiIndex + 1) % 7;
}

export function isScheduleActiveOnTuyaWeekday(loops: string | undefined, tuyaWeekday: number): boolean {
  if (!loops || loops.length !== 7) return true;
  if (loops === '0000000') return true; // One-time schedule
  return loops[tuyaWeekday] === '1';
}

export function parseScheduleTime(timeStr: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((timeStr || '').trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export function extractDesiredSwitchState(timer: ScheduleTimer): boolean | null {
  const fn = timer.functions?.find((f) => f.code === 'switch_1');
  if (!fn || typeof fn.value !== 'boolean') return null;
  return fn.value;
}

export interface DueEventCandidate {
  eventKey: string;
  timerId: string;
  aliasName: string;
  scheduledTime: string;
  scheduledAtMs: number;
  desiredState: boolean;
}

/**
 * Finds the most recent due schedule event within [nowMs - catchupWindowMinutes, nowMs]
 * that has not been processed yet.
 */
export function findLatestDueScheduleEvent(
  timers: ScheduleTimer[],
  nowMs: number,
  processedEventKeys: string[],
  options: { timeZone?: string; catchupWindowMinutes?: number; verificationDelayMinutes?: number } = {}
): DueEventCandidate | null {
  const timeZone = options.timeZone || 'Europe/Moscow';
  const catchupWindowMinutes = options.catchupWindowMinutes ?? 60;
  const verificationDelayMinutes = Math.max(0, options.verificationDelayMinutes ?? 1);
  const delayMs = verificationDelayMinutes * 60_000;
  const windowMs = Math.max(catchupWindowMinutes * 60_000, delayMs + 60_000);
  const processedSet = new Set(processedEventKeys);

  // Evaluate today and yesterday in case a schedule happened shortly before midnight
  const candidates: DueEventCandidate[] = [];

  for (const dayOffset of [0, 1]) {
    const probeMs = nowMs - dayOffset * 86_400_000;
    const tp = getTimePartsInZone(probeMs, timeZone);
    const currentMinOfDay = tp.hour * 60 + tp.minute;

    for (const timer of timers) {
      if (timer.enabled === false) continue;
      const timerId = timer.timer_id || timer.id;
      if (!timerId) continue;

      const parsed = parseScheduleTime(timer.time);
      if (!parsed) continue;

      if (!isScheduleActiveOnTuyaWeekday(timer.loops, tp.tuyaWeekday)) continue;

      const desiredState = extractDesiredSwitchState(timer);
      if (desiredState === null) continue;

      const schedMinOfDay = parsed.hour * 60 + parsed.minute;
      // Approximate scheduled timestamp relative to probeMs in that timezone
      const probeStartOfMinuteMs = probeMs - tp.second * 1000 - (probeMs % 1000);
      const deltaMinutes = schedMinOfDay - currentMinOfDay;
      const scheduledAtMs = probeStartOfMinuteMs + deltaMinutes * 60_000;

      if (scheduledAtMs + delayMs > nowMs) continue;
      if (nowMs - scheduledAtMs > windowMs) continue;

      const hhmm = `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
      const eventKey = `${timerId}_${tp.dateKey}_${hhmm}`;
      if (processedSet.has(eventKey)) continue;

      candidates.push({
        eventKey,
        timerId,
        aliasName: timer.alias_name || 'Расписание',
        scheduledTime: hhmm,
        scheduledAtMs,
        desiredState,
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.scheduledAtMs - a.scheduledAtMs);
  return candidates[0];
}

function appendBoundedEventKey(keys: string[], newKey: string, maxLen = 250): string[] {
  if (keys.includes(newKey)) return keys;
  const next = [...keys, newKey];
  return next.length > maxLen ? next.slice(next.length - maxLen) : next;
}

/**
 * Advances the Schedule Guard state machine by one verification step.
 * Pure function — deterministic and fully unit-testable.
 */
export function stepScheduleGuard(
  prevState: GuardState,
  timers: ScheduleTimer[],
  plug: PlugSnapshot,
  nowMs: number,
  options: {
    timeZone?: string;
    catchupWindowMinutes?: number;
    verificationDelayMinutes?: number;
    forceScan?: boolean;
    language?: AppLanguage;
  } = {}
): { state: GuardState; actions: GuardAction[] } {
  const lang: AppLanguage = options.language === 'ru' ? 'ru' : 'en';
  const isRu = lang === 'ru';
  const actions: GuardAction[] = [];

  if (!prevState.enabled) {
    return {
      state: { ...prevState, activeWatch: null },
      actions,
    };
  }

  let state: GuardState = {
    ...prevState,
    processedEventKeys: [...prevState.processedEventKeys],
    activeWatch: prevState.activeWatch ? { ...prevState.activeWatch } : null,
  };

  // 1. Check if a new scheduled event is due now
  const due = findLatestDueScheduleEvent(timers, nowMs, state.processedEventKeys, options);
  if (due) {
    const existing = state.activeWatch;
    if (!existing || due.scheduledAtMs >= existing.scheduledAtMs) {
      if (existing) {
        actions.push({
          type: 'log_only',
          level: 'info',
          title: isRu
            ? `Наблюдение за ${existing.scheduledTime} заменено новым расписанием`
            : `Watch for ${existing.scheduledTime} superseded by newer schedule`,
          detail: isRu
            ? `Новое событие ${due.scheduledTime} («${due.aliasName}») отменило предыдущее ожидание.`
            : `New event ${due.scheduledTime} ("${due.aliasName}") replaced the previous pending watch.`,
        });
      }

      state.processedEventKeys = appendBoundedEventKey(state.processedEventKeys, due.eventKey);
      state.activeWatch = {
        eventKey: due.eventKey,
        timerId: due.timerId,
        aliasName: due.aliasName,
        scheduledTime: due.scheduledTime,
        scheduledAtMs: due.scheduledAtMs,
        desiredState: due.desiredState,
        startedAtMs: nowMs,
        lastCheckAtMs: null,
        nextCheckAtMs: nowMs,
        attempts: 0,
        commandRetries: 0,
        issueReported: false,
        lastFailureReason: null,
      };
    }
  }

  const watch = state.activeWatch;
  if (!watch) {
    return { state, actions };
  }

  // Respect 1-minute interval unless this is the first check or forced
  const shouldScanNow =
    options.forceScan ||
    watch.lastCheckAtMs === null ||
    nowMs >= watch.nextCheckAtMs;

  if (!shouldScanNow) {
    return { state, actions };
  }

  state.lastScanAtMs = nowMs;
  const actionPast = isRu
    ? watch.desiredState ? 'включена' : 'выключена'
    : watch.desiredState ? 'turned ON' : 'turned OFF';
  const actionInf = isRu
    ? watch.desiredState ? 'включить' : 'выключить'
    : watch.desiredState ? 'turn ON' : 'turn OFF';
  const targetWord = isRu
    ? watch.desiredState ? 'ВКЛ' : 'ВЫКЛ'
    : watch.desiredState ? 'ON' : 'OFF';
  const currentWord = isRu
    ? plug.switchOn ? 'ВКЛ' : 'ВЫКЛ'
    : plug.switchOn ? 'ON' : 'OFF';

  // Case A: Plug is online and already matches desired state -> resolve & STOP scanning
  if (plug.online && plug.switchOn === watch.desiredState) {
    const resolvedMsg =
      watch.issueReported || watch.commandRetries > 0
        ? isRu
          ? `✅ <b>Розетка ${actionPast}</b>\nРасписание ${watch.scheduledTime} («${watch.aliasName}») подтверждено после ${Math.max(1, watch.attempts)} мин. контроля. Сканирование остановлено до следующего события.`
          : `✅ <b>Plug ${actionPast}</b>\nSchedule ${watch.scheduledTime} ("${watch.aliasName}") confirmed after ${Math.max(1, watch.attempts)} min of monitoring. Scanning stopped until next event.`
        : null;

    if (resolvedMsg) {
      actions.push({
        type: 'notify_telegram',
        level: 'success',
        title: isRu ? `Подтверждено: розетка ${actionPast}` : `Confirmed: plug ${actionPast}`,
        detail: isRu
          ? `Расписание ${watch.scheduledTime} («${watch.aliasName}») выполнено. Сканирование остановлено.`
          : `Schedule ${watch.scheduledTime} ("${watch.aliasName}") completed. Scanning stopped.`,
        text: resolvedMsg,
      });
    } else {
      actions.push({
        type: 'log_only',
        level: 'success',
        title: isRu ? `Выполнено вовремя (${watch.scheduledTime})` : `Executed on time (${watch.scheduledTime})`,
        detail: isRu
          ? `Розетка ${actionPast} по расписанию «${watch.aliasName}». Сканирование остановлено.`
          : `Plug ${actionPast} per schedule "${watch.aliasName}". Scanning stopped.`,
      });
    }

    state.activeWatch = null;
    state.lastResolvedAtMs = nowMs;
    state.lastResolvedSummary = `${watch.scheduledTime} · ${watch.aliasName} (${targetWord})`;
    return { state, actions };
  }

  // Case B: Plug is offline / unreachable
  watch.attempts += 1;
  watch.lastCheckAtMs = nowMs;
  watch.nextCheckAtMs = nowMs + SCAN_INTERVAL_MS;

  if (!plug.online || plug.switchOn === null) {
    const reasonChanged = watch.lastFailureReason !== 'offline';
    if (!watch.issueReported || reasonChanged) {
      watch.issueReported = true;
      watch.lastFailureReason = 'offline';
      actions.push({
        type: 'notify_telegram',
        level: 'warning',
        title: isRu ? `Розетка недоступна (${watch.scheduledTime})` : `Plug unreachable (${watch.scheduledTime})`,
        detail: isRu
          ? `Не удалось проверить расписание «${watch.aliasName}» (${targetWord}): устройство офлайн. Повторная проверка через 1 мин.`
          : `Could not verify schedule "${watch.aliasName}" (${targetWord}): device offline. Retrying in 1 min.`,
        text: isRu
          ? `⚠️ <b>Розетка недоступна</b>\n` +
            `По расписанию <b>${watch.scheduledTime}</b> («${watch.aliasName}») розетка должна быть ${actionPast}, но устройство не в сети (нет света или интернета).\n` +
            `Проверяю раз в минуту и применю команду при появлении связи.`
          : `⚠️ <b>Plug unreachable</b>\n` +
            `Schedule <b>${watch.scheduledTime}</b> ("${watch.aliasName}") expected the plug to be ${actionPast}, but the device is offline (power or internet outage).\n` +
            `Checking every minute and will apply the command once connection returns.`,
      });
    } else {
      actions.push({
        type: 'log_only',
        level: 'warning',
        title: isRu ? `Попытка #${watch.attempts}: устройство офлайн` : `Attempt #${watch.attempts}: device offline`,
        detail: isRu
          ? `Ожидаю восстановления связи для расписания ${watch.scheduledTime} («${watch.aliasName}»).`
          : `Waiting for connection recovery for schedule ${watch.scheduledTime} ("${watch.aliasName}").`,
      });
    }
    return { state, actions };
  }

  // Case C: Plug is online, but in the wrong state (e.g. missed Tuya cloud signal)
  const shouldAlert = !watch.issueReported || watch.lastFailureReason === 'offline';
  watch.lastFailureReason = 'wrong_state';

  if (shouldAlert) {
    watch.issueReported = true;
    actions.push({
      type: 'notify_telegram',
      level: 'warning',
      title: isRu
        ? `Расписание ${watch.scheduledTime} не сработало вовремя`
        : `Schedule ${watch.scheduledTime} did not trigger on time`,
      detail: isRu
        ? `Розетка в сети, но всё ещё ${currentWord} вместо ${targetWord}. Отправляю команду «${actionInf}»...`
        : `Plug is online, but still ${currentWord} instead of ${targetWord}. Sending "${actionInf}" command...`,
      text: isRu
        ? `⚠️ <b>Розетка не была ${actionPast} вовремя!</b>\n` +
          `Расписание <b>${watch.scheduledTime}</b> («${watch.aliasName}»): требуется <b>${targetWord}</b>, сейчас <b>${currentWord}</b>.\n` +
          `Пытаюсь ${actionInf} принудительно (проверка раз в минуту).`
        : `⚠️ <b>Plug was not ${actionPast} on time!</b>\n` +
          `Schedule <b>${watch.scheduledTime}</b> ("${watch.aliasName}"): expected <b>${targetWord}</b>, currently <b>${currentWord}</b>.\n` +
          `Sending forced command (checking every minute).`,
    });
  } else {
    actions.push({
      type: 'log_only',
      level: 'warning',
      title: isRu
        ? `Повтор #${watch.attempts}: розетка всё ещё ${currentWord}`
        : `Retry #${watch.attempts}: plug is still ${currentWord}`,
      detail: isRu
        ? `Повторная попытка ${actionInf} по расписанию ${watch.scheduledTime}.`
        : `Retrying to ${actionInf} for schedule ${watch.scheduledTime}.`,
    });
  }

  watch.commandRetries += 1;
  actions.push({
    type: 'send_command',
    desiredState: watch.desiredState,
    timerId: watch.timerId,
    scheduledTime: watch.scheduledTime,
    aliasName: watch.aliasName,
  });

  return { state, actions };
}

/**
 * Evaluates the immediate outcome of a command dispatched by Schedule Guard.
 * If the command succeeded and confirmed the target state, stops scanning and emits confirmation.
 */
export function resolveGuardCommandResult(
  prevState: GuardState,
  success: boolean,
  confirmedSwitchOn: boolean | null,
  nowMs: number,
  errorText?: string,
  language: AppLanguage = 'en'
): { state: GuardState; actions: GuardAction[] } {
  const watch = prevState.activeWatch;
  if (!watch) return { state: prevState, actions: [] };

  const isRu = language === 'ru';
  const actions: GuardAction[] = [];
  const state: GuardState = {
    ...prevState,
    activeWatch: { ...watch },
  };

  const actionPast = isRu
    ? watch.desiredState ? 'включена' : 'выключена'
    : watch.desiredState ? 'turned ON' : 'turned OFF';
  const targetWord = isRu
    ? watch.desiredState ? 'ВКЛ' : 'ВЫКЛ'
    : watch.desiredState ? 'ON' : 'OFF';

  if (success && (confirmedSwitchOn === watch.desiredState || confirmedSwitchOn === null)) {
    actions.push({
      type: 'notify_telegram',
      level: 'success',
      title: isRu ? `Успешно ${actionPast} по контролю расписания` : `Successfully ${actionPast} by schedule guard`,
      detail: isRu
        ? `Команда для расписания ${watch.scheduledTime} («${watch.aliasName}») выполнена. Сканирование остановлено.`
        : `Command for schedule ${watch.scheduledTime} ("${watch.aliasName}") completed. Scanning stopped.`,
      text: isRu
        ? `✅ <b>Розетка успешно ${actionPast}</b>\n` +
          `Принудительное срабатывание по расписанию <b>${watch.scheduledTime}</b> («${watch.aliasName}») выполнено (попыток: ${watch.commandRetries}).\n` +
          `Сканирование остановлено до следующего события расписания.`
        : `✅ <b>Plug successfully ${actionPast}</b>\n` +
          `Forced recovery for schedule <b>${watch.scheduledTime}</b> ("${watch.aliasName}") succeeded (attempts: ${watch.commandRetries}).\n` +
          `Scanning stopped until the next scheduled event.`,
    });
    state.activeWatch = null;
    state.lastResolvedAtMs = nowMs;
    state.lastResolvedSummary = `${watch.scheduledTime} · ${watch.aliasName} (${targetWord})`;
    return { state, actions };
  }

  if (state.activeWatch) {
    state.activeWatch.lastFailureReason = 'command_failed';
  }
  actions.push({
    type: 'log_only',
    level: 'error',
    title: isRu ? `Команда переключения не подтверждена` : `Switch command not confirmed`,
    detail:
      errorText ||
      (isRu
        ? `Повторная попытка для ${watch.scheduledTime} будет выполнена через 1 минуту.`
        : `Will retry for ${watch.scheduledTime} in 1 minute.`),
  });

  return { state, actions };
}
