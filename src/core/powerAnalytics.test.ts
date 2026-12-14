import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregatePowerRange,
  computePeriodBreakdown,
  computePowerStats,
  type PowerSample,
} from './powerAnalytics';

test('aggregatePowerRange buckets samples and ignores offline entries', () => {
  const samples: PowerSample[] = [
    { ts: 100, powerW: 100, switchOn: true, voltageV: 230, currentA: 0.43, online: true },
    { ts: 110, powerW: 200, switchOn: true, voltageV: 230, currentA: 0.86, online: true },
    { ts: 115, powerW: 999, switchOn: true, voltageV: 230, currentA: 4.0, online: false },
    { ts: 180, powerW: 0, switchOn: false, voltageV: 230, currentA: 0, online: true },
  ];

  const buckets = aggregatePowerRange(samples, 0, 300, 60);
  assert.equal(buckets.length, 2);
  assert.equal(buckets[0].ts, 60);
  assert.equal(buckets[0].avgPowerW, 150);
  assert.equal(buckets[0].onFraction, 1);
  assert.equal(buckets[1].ts, 180);
  assert.equal(buckets[1].avgPowerW, 0);
  assert.equal(buckets[1].onFraction, 0);
});

test('computePowerStats calculates exact kWh, cost, average on-power, and peak power', () => {
  const samples: PowerSample[] = [];
  // 12 samples at 300s interval = 1 hour total, 1000W for first 30 min (0.5 kWh)
  for (let i = 0; i < 12; i++) {
    samples.push({
      ts: 1000 + i * 300,
      powerW: i < 6 ? 1000 : 0,
      switchOn: i < 6,
      voltageV: 229.5,
      currentA: i < 6 ? 4.35 : 0,
      online: true,
    });
  }

  const stats = computePowerStats(samples, 1000, 1000 + 12 * 300, 5, 6.0);
  assert.equal(stats.samples, 12);
  assert.equal(stats.onSamples, 6);
  assert.equal(stats.onPct, 50);
  assert.equal(stats.avgPowerOnW, 1000);
  assert.equal(stats.peakPowerW, 1000);
  assert.ok(Math.abs(stats.energyKwh - 0.5) < 0.001);
  assert.ok(Math.abs(stats.cost - 3.0) < 0.01);
});

test('computePowerStats handles mixed 300s and 5s intervals accurately', () => {
  const samples: PowerSample[] = [];
  // 1 hour @ 300s interval = 12 samples @ 1000W => 1.0 kWh
  for (let i = 0; i < 12; i++) {
    samples.push({
      ts: i * 300,
      powerW: 1000,
      switchOn: true,
      voltageV: 230,
      currentA: 4.35,
      online: true,
    });
  }
  // Followed by 1 hour @ 5s interval = 720 samples @ 500W => 0.5 kWh
  for (let i = 0; i < 720; i++) {
    samples.push({
      ts: 3600 + i * 5,
      powerW: 500,
      switchOn: true,
      voltageV: 230,
      currentA: 2.17,
      online: true,
    });
  }

  const stats = computePowerStats(samples, 0, 7200, 5, 10);
  // Total energy must be ~1.500 kWh, cost ~15.00
  assert.ok(Math.abs(stats.energyKwh - 1.5) < 0.02, `Expected ~1.5 kWh, got ${stats.energyKwh}`);
  assert.ok(Math.abs(stats.cost - 15.0) < 0.2, `Expected ~15 cost, got ${stats.cost}`);
});

test('computePeriodBreakdown groups into days and months with tariff calculation', () => {
  // 2026-12-10 10:00..11:00 UTC (2 samples, 1h apart? Wait: 1800s buckets -> 2000W = 1.0 kWh)
  const day1 = Math.floor(Date.UTC(2026, 10, 15, 12, 0, 0) / 1000); // Nov 15
  const day2 = Math.floor(Date.UTC(2026, 11, 10, 12, 0, 0) / 1000); // Dec 10

  const samples: PowerSample[] = [
    { ts: day1, powerW: 1000, switchOn: true, voltageV: 230, currentA: 4.3, online: true },
    { ts: day1 + 1800, powerW: 1000, switchOn: true, voltageV: 230, currentA: 4.3, online: true },
    { ts: day2, powerW: 2000, switchOn: true, voltageV: 230, currentA: 8.6, online: true },
    { ts: day2 + 1800, powerW: 2000, switchOn: true, voltageV: 230, currentA: 8.6, online: true },
  ];

  const byMonthEn = computePeriodBreakdown(samples, {
    startTs: day1 - 100,
    endTs: day2 + 3600,
    granularity: 'month',
    timeZone: 'UTC',
    tariffPerKwh: 5,
    pollIntervalSec: 1800,
  });

  assert.equal(byMonthEn.length, 2);
  assert.equal(byMonthEn[0].key, '2026-12');
  assert.equal(byMonthEn[0].label, 'December 2026');
  assert.ok(Math.abs(byMonthEn[0].energyKwh - 2.0) < 0.01);
  assert.ok(Math.abs(byMonthEn[0].cost - 10.0) < 0.05);

  assert.equal(byMonthEn[1].key, '2026-11');
  assert.equal(byMonthEn[1].label, 'November 2026');
  assert.ok(Math.abs(byMonthEn[1].energyKwh - 1.0) < 0.01);
  assert.ok(Math.abs(byMonthEn[1].cost - 5.0) < 0.05);

  const byMonthRu = computePeriodBreakdown(samples, {
    startTs: day1 - 100,
    endTs: day2 + 3600,
    granularity: 'month',
    timeZone: 'UTC',
    tariffPerKwh: 5,
    pollIntervalSec: 1800,
    language: 'ru',
  });
  assert.equal(byMonthRu[0].label, 'Декабрь 2026');
  assert.equal(byMonthRu[1].label, 'Ноябрь 2026');
});

test('computePeriodBreakdown handles 17k samples and half-hour timezone offsets accurately', () => {
  const baseTs = Math.floor(Date.UTC(2026, 11, 13, 0, 0, 0) / 1000);
  const samples: PowerSample[] = [];
  for (let i = 0; i < 17280; i++) {
    samples.push({
      ts: baseTs + i * 5,
      powerW: 120,
      switchOn: true,
      voltageV: 230,
      currentA: 0.52,
      online: true,
    });
  }

  const hourly = computePeriodBreakdown(samples, {
    startTs: baseTs + 3600,
    endTs: baseTs + 7199,
    granularity: 'hour',
    timeZone: 'Asia/Kolkata', // UTC+05:30
    tariffPerKwh: 5,
    pollIntervalSec: 5,
  });

  assert.equal(hourly.length, 2);
  // 01:00..01:59 UTC == 06:30..07:29 IST -> splits evenly into T07 (newest) and T06
  assert.ok(hourly[0].key.endsWith('T07'));
  assert.equal(hourly[0].samples, 360);
  assert.ok(hourly[1].key.endsWith('T06'));
  assert.equal(hourly[1].samples, 360);
});
