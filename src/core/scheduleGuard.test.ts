import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialGuardState,
  findLatestDueScheduleEvent,
  getTimePartsInZone,
  resolveGuardCommandResult,
  SCAN_INTERVAL_MS,
  stepScheduleGuard,
  type ScheduleTimer,
} from './scheduleGuard';

function makeUtcMsForMoscow(year: number, month: number, day: number, hour: number, minute: number): number {
  // Europe/Moscow is UTC+3 year-round
  return Date.UTC(year, month - 1, day, hour - 3, minute, 10);
}

const eveningOffTimer: ScheduleTimer = {
  id: 't_off',
  alias_name: 'Вечернее отключение',
  time: '18:30',
  loops: '1111111',
  functions: [{ code: 'switch_1', value: false }],
};

const morningOnTimer: ScheduleTimer = {
  id: 't_on',
  alias_name: 'Утреннее включение',
  time: '08:00',
  loops: '1111111',
  functions: [{ code: 'switch_1', value: true }],
};

test('getTimePartsInZone formats Moscow time and weekday accurately', () => {
  // 2026-12-14 is Monday (tuyaWeekday = 1)
  const ms = makeUtcMsForMoscow(2026, 12, 14, 18, 30);
  const parts = getTimePartsInZone(ms, 'Europe/Moscow');
  assert.equal(parts.dateKey, '2026-12-14');
  assert.equal(parts.hour, 18);
  assert.equal(parts.minute, 30);
  assert.equal(parts.tuyaWeekday, 1);
});

test('loops bitmask filters weekdays accurately (Sun=0, Mon=1..Sat=6)', () => {
  const monOnly: ScheduleTimer = {
    id: 'mon',
    alias_name: 'Только Пн',
    time: '18:30',
    loops: '0100000',
    functions: [{ code: 'switch_1', value: false }],
  };
  const mondayMs = makeUtcMsForMoscow(2026, 12, 14, 18, 31);
  const tuesdayMs = makeUtcMsForMoscow(2026, 12, 15, 18, 31);

  assert.ok(findLatestDueScheduleEvent([monOnly], mondayMs, [], { timeZone: 'Europe/Moscow' }));
  assert.equal(findLatestDueScheduleEvent([monOnly], tuesdayMs, [], { timeZone: 'Europe/Moscow' }), null);
});

test('stops scanning immediately when plug switched off on time after default 1-min grace period', () => {
  const state0 = createInitialGuardState(true);
  const at1830 = makeUtcMsForMoscow(2026, 12, 14, 18, 30);

  // At 18:30:10 (within default 1-minute delay), guard must wait and NOT fire early
  const early = stepScheduleGuard(
    state0,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: true },
    at1830,
    { timeZone: 'Europe/Moscow' }
  );
  assert.equal(early.state.activeWatch, null);
  assert.equal(early.actions.length, 0);

  // At 18:31:10 (1 minute after 18:30), guard checks and sees plug is OFF -> success
  const at1831 = at1830 + SCAN_INTERVAL_MS;
  const res = stepScheduleGuard(
    early.state,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: false },
    at1831,
    { timeZone: 'Europe/Moscow' }
  );

  assert.equal(res.state.activeWatch, null);
  assert.equal(res.actions.length, 1);
  assert.equal(res.actions[0].type, 'log_only');
  assert.equal(res.actions[0].level, 'success');

  // Next minute: still idle, no extra scan or telegram alerts
  const at1832 = at1831 + SCAN_INTERVAL_MS;
  const res2 = stepScheduleGuard(
    res.state,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: true }, // e.g., user turned it on manually later
    at1832,
    { timeZone: 'Europe/Moscow' }
  );
  assert.equal(res2.state.activeWatch, null);
  assert.equal(res2.actions.length, 0);
});

test('configurable verificationDelayMinutes waits N minutes before alerting/retrying', () => {
  const state0 = createInitialGuardState(true);
  const at0800 = makeUtcMsForMoscow(2026, 12, 14, 8, 0);

  // With 2-min delay: at 08:01 plug is still off, guard does NOT retry yet
  const at0801 = at0800 + SCAN_INTERVAL_MS;
  const waiting = stepScheduleGuard(
    state0,
    [morningOnTimer],
    { online: true, switchOn: false },
    at0801,
    { timeZone: 'Europe/Moscow', verificationDelayMinutes: 2 }
  );
  assert.equal(waiting.state.activeWatch, null);
  assert.equal(waiting.actions.length, 0);

  // At 08:02 (2 min elapsed), plug is now ON -> confirms on time without spurious retry
  const at0802 = at0800 + 2 * SCAN_INTERVAL_MS;
  const confirmed = stepScheduleGuard(
    waiting.state,
    [morningOnTimer],
    { online: true, switchOn: true },
    at0802,
    { timeZone: 'Europe/Moscow', verificationDelayMinutes: 2 }
  );
  assert.equal(confirmed.state.activeWatch, null);
  assert.equal(confirmed.actions[0]?.type, 'log_only');
  assert.equal(confirmed.actions[0]?.level, 'success');

  // With 0-min delay: checks immediately at scheduled minute
  const immediate = stepScheduleGuard(
    createInitialGuardState(true),
    [morningOnTimer],
    { online: true, switchOn: false },
    at0800,
    { timeZone: 'Europe/Moscow', verificationDelayMinutes: 0 }
  );
  assert.ok(immediate.state.activeWatch);
  assert.ok(immediate.actions.some((a) => a.type === 'send_command' && a.desiredState === true));
});

test('power/internet outage at 18:30 -> notifies unavailable -> scans every minute -> retries & confirms on recovery -> stops until 08:00', () => {
  let state = createInitialGuardState(true);
  const at1831 = makeUtcMsForMoscow(2026, 12, 14, 18, 31);

  // 18:31 (after 1-min delay) — plug offline (default English)
  const r1 = stepScheduleGuard(state, [eveningOffTimer, morningOnTimer], { online: false, switchOn: null }, at1831, {
    timeZone: 'Europe/Moscow',
  });
  state = r1.state;
  assert.ok(state.activeWatch);
  assert.equal(state.activeWatch.attempts, 1);
  assert.equal(state.activeWatch.issueReported, true);
  assert.equal(r1.actions[0].type, 'notify_telegram');
  assert.match((r1.actions[0] as { text: string }).text, /unreachable/i);

  // 18:32 — still offline: should NOT spam Telegram again, only log_only
  const r2 = stepScheduleGuard(
    state,
    [eveningOffTimer, morningOnTimer],
    { online: false, switchOn: null },
    at1831 + SCAN_INTERVAL_MS,
    { timeZone: 'Europe/Moscow' }
  );
  state = r2.state;
  assert.ok(state.activeWatch);
  assert.equal(state.activeWatch.attempts, 2);
  assert.equal(r2.actions[0].type, 'log_only');

  // 18:33 — power/internet returns, plug is still ON -> notifies + sends OFF command
  const r3 = stepScheduleGuard(
    state,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: true },
    at1831 + 2 * SCAN_INTERVAL_MS,
    { timeZone: 'Europe/Moscow' }
  );
  state = r3.state;
  assert.ok(state.activeWatch);
  assert.equal(state.activeWatch.commandRetries, 1);
  assert.ok(r3.actions.some((a) => a.type === 'notify_telegram'));
  const cmd = r3.actions.find((a) => a.type === 'send_command');
  assert.ok(cmd && cmd.type === 'send_command' && cmd.desiredState === false);

  // Command succeeds -> Telegram confirmation sent + watch stops (activeWatch = null)
  const r4 = resolveGuardCommandResult(state, true, false, at1831 + 2 * SCAN_INTERVAL_MS + 1000, undefined, 'ru');
  state = r4.state;
  assert.equal(state.activeWatch, null);
  assert.equal(r4.actions[0].type, 'notify_telegram');
  assert.match((r4.actions[0] as { text: string }).text, /успешно выключена/i);

  // 18:34 — stays idle, no scanning until 08:01
  const r5 = stepScheduleGuard(
    state,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: false },
    at1831 + 3 * SCAN_INTERVAL_MS,
    { timeZone: 'Europe/Moscow' }
  );
  assert.equal(r5.state.activeWatch, null);
  assert.equal(r5.actions.length, 0);

  // Next morning 08:01 (after 1-min delay) — morning ON check starts identically!
  const at0801 = makeUtcMsForMoscow(2026, 12, 15, 8, 1);
  const r6 = stepScheduleGuard(
    r5.state,
    [eveningOffTimer, morningOnTimer],
    { online: true, switchOn: false },
    at0801,
    { timeZone: 'Europe/Moscow' }
  );
  assert.ok(r6.state.activeWatch);
  assert.equal(r6.state.activeWatch.desiredState, true);
  assert.ok(r6.actions.some((a) => a.type === 'send_command' && a.desiredState === true));
});
