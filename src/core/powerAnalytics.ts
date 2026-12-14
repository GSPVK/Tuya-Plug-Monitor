import type { AppLanguage } from './i18n.ts';

export interface PowerSample {
  ts: number;        // Unix seconds
  powerW: number;
  switchOn: boolean;
  voltageV: number;
  currentA: number;
  online: boolean;
}

export interface PowerBucket {
  ts: number;        // Bucket start Unix seconds
  avgPowerW: number;
  onFraction: number;
}

export interface PowerStats {
  samples: number;
  onSamples: number;
  onTimeSec: number;
  onPct: number;
  energyKwh: number;
  cost: number;
  avgPowerOnW: number;
  peakPowerW: number;
  coverageHours: number;
}

export type BreakdownGranularity = 'hour' | 'day' | 'week' | 'month';

export interface PeriodBreakdownRow {
  key: string;
  label: string;
  startTs: number;
  endTs: number;
  samples: number;
  onTimeSec: number;
  onPct: number;
  energyKwh: number;
  cost: number;
  avgPowerOnW: number;
  peakPowerW: number;
}

export function chooseBucketSeconds(rangeSeconds: number, pollIntervalSec = 5): number {
  if (rangeSeconds <= 3600) return Math.max(pollIntervalSec, 15);
  if (rangeSeconds <= 21600) return 60;
  if (rangeSeconds <= 86400) return 300;
  if (rangeSeconds <= 604800) return 1800;
  return 3600;
}

function sliceSortedRange(samples: PowerSample[], startTs: number, endTs: number): PowerSample[] {
  const n = samples.length;
  if (n === 0 || endTs < startTs) return [];
  // Fast check: LocalStore keeps samples sorted; if unsorted edge input, fall back to full scan
  if (n > 1 && samples[0].ts > samples[n - 1].ts) {
    return samples;
  }

  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].ts < startTs) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = lo;

  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid].ts <= endTs) lo = mid + 1;
    else hi = mid;
  }
  const endIdx = lo;

  if (startIdx >= endIdx) return [];
  // Verify boundary monotonicity quickly; if sample order looks non-monotonic, return full array for safe scan
  if (
    startIdx > 0 && samples[startIdx - 1].ts > samples[startIdx].ts ||
    (endIdx < n && endIdx > 0 && samples[endIdx - 1].ts > samples[endIdx].ts)
  ) {
    return samples;
  }
  return samples.slice(startIdx, endIdx);
}

export function aggregatePowerRange(
  samples: PowerSample[],
  startTs: number,
  endTs: number,
  bucketSeconds = 60
): PowerBucket[] {
  const buckets = new Map<number, { powerSum: number; onSum: number; count: number }>();
  const slice = sliceSortedRange(samples, startTs, endTs);

  for (const s of slice) {
    if (!s.online || s.ts < startTs || s.ts > endTs) continue;
    const bTs = Math.floor(s.ts / bucketSeconds) * bucketSeconds;
    const cur = buckets.get(bTs);
    if (cur) {
      cur.powerSum += s.powerW;
      cur.onSum += s.switchOn ? 1 : 0;
      cur.count += 1;
    } else {
      buckets.set(bTs, {
        powerSum: s.powerW,
        onSum: s.switchOn ? 1 : 0,
        count: 1,
      });
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([ts, acc]) => ({
      ts,
      avgPowerW: acc.powerSum / acc.count,
      onFraction: acc.onSum / acc.count,
    }));
}

/**
 * Computes time-weighted energy, runtime, cost, and peak statistics over [startTs, endTs].
 * Properly handles mixed sampling resolutions (e.g. 5s live + 5m archived + 30m long-term)
 * and avoids extrapolating energy across long server downtime or offline gaps.
 */
export function computePowerStats(
  samples: PowerSample[],
  startTs: number,
  endTs: number,
  pollIntervalSec = 5,
  tariffPerKwh = 0
): PowerStats {
  const slice = sliceSortedRange(samples, startTs, endTs);
  const inRange: PowerSample[] = [];
  let isSorted = true;
  let prevTs = -Infinity;

  for (const s of slice) {
    if (s.ts < startTs || s.ts > endTs) continue;
    if (s.ts < prevTs) isSorted = false;
    prevTs = s.ts;
    inRange.push(s);
  }

  if (!isSorted) {
    inRange.sort((a, b) => a.ts - b.ts);
  }

  if (inRange.length === 0) {
    return {
      samples: 0,
      onSamples: 0,
      onTimeSec: 0,
      onPct: 0,
      energyKwh: 0,
      cost: 0,
      avgPowerOnW: 0,
      peakPowerW: 0,
      coverageHours: 0,
    };
  }

  let onlineCount = 0;
  let onSamples = 0;
  let totalOnlineSec = 0;
  let onTimeSec = 0;
  let onWeightedPower = 0;
  let energyWh = 0;
  let peakPowerW = 0;
  let firstOnlineTs: number | null = null;
  let lastOnlineTs: number | null = null;
  let lastValidDt = pollIntervalSec;

  const MAX_CONTINUOUS_GAP_SEC = 2100; // Covers up to 30-min archived buckets cleanly

  for (let i = 0; i < inRange.length; i++) {
    const s = inRange[i];
    const next = i + 1 < inRange.length ? inRange[i + 1] : null;
    const rawGap = next ? next.ts - s.ts : null;

    let dt: number;
    if (rawGap === null) {
      dt = lastValidDt;
    } else if (rawGap <= 0) {
      dt = 0;
    } else if (rawGap <= MAX_CONTINUOUS_GAP_SEC) {
      dt = rawGap;
      lastValidDt = rawGap;
    } else {
      dt = Math.min(lastValidDt, 300);
    }

    if (!s.online) continue;

    onlineCount += 1;
    totalOnlineSec += dt;
    if (firstOnlineTs === null) firstOnlineTs = s.ts;
    lastOnlineTs = s.ts;

    if (s.powerW > peakPowerW) peakPowerW = s.powerW;
    energyWh += (s.powerW * dt) / 3600;

    if (s.switchOn) {
      onSamples += 1;
      onTimeSec += dt;
      onWeightedPower += s.powerW * dt;
    }
  }

  if (onlineCount === 0) {
    return {
      samples: 0,
      onSamples: 0,
      onTimeSec: 0,
      onPct: 0,
      energyKwh: 0,
      cost: 0,
      avgPowerOnW: 0,
      peakPowerW: 0,
      coverageHours: 0,
    };
  }

  const energyKwh = energyWh / 1000;
  const safeTariff = Number.isFinite(tariffPerKwh) && tariffPerKwh > 0 ? tariffPerKwh : 0;
  const spanSec = firstOnlineTs !== null && lastOnlineTs !== null ? Math.max(0, lastOnlineTs - firstOnlineTs) : 0;

  return {
    samples: onlineCount,
    onSamples,
    onTimeSec: Math.round(onTimeSec),
    onPct: totalOnlineSec > 0 ? (onTimeSec / totalOnlineSec) * 100 : 0,
    energyKwh,
    cost: energyKwh * safeTariff,
    avgPowerOnW: onTimeSec > 0 ? onWeightedPower / onTimeSec : 0,
    peakPowerW,
    coverageHours: spanSec / 3600,
  };
}

interface ZoneDateParts {
  year: number;
  month: number; // 1..12
  day: number;   // 1..31
  hour: number;  // 0..23
  minute: number;
  second: number;
  weekdayIndex: number; // 0=Mon .. 6=Sun
}

const MONTH_NAMES: Record<AppLanguage, string[]> = {
  en: [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ],
  ru: [
    'Январь',
    'Февраль',
    'Март',
    'Апрель',
    'Май',
    'Июнь',
    'Июль',
    'Август',
    'Сентябрь',
    'Октябрь',
    'Ноябрь',
    'Декабрь',
  ],
};

const WEEKDAY_SHORT: Record<AppLanguage, string[]> = {
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ru: ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'],
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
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
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

interface SlotMeta {
  year: number;
  month: number;
  day: number;
  hour: number;
  slotMinuteBase: number;
  weekdayIndex: number;
}

const MON_FIRST_MAP: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

const zoneSlotCache = new Map<string, SlotMeta>();

function getZoneParts(tsSec: number, timeZone: string): ZoneDateParts {
  // All world timezones have UTC offsets divisible by 15 minutes (900s),
  // and DST transitions occur at 15/30/60-min boundaries, so year/month/day/hour/weekday
  // are invariant within each 900s slot.
  const slot = Math.floor(tsSec / 900);
  const offsetInSlot = ((tsSec % 900) + 900) % 900;
  const cacheKey = `${timeZone}|${slot}`;
  let slotMeta = zoneSlotCache.get(cacheKey);

  if (!slotMeta) {
    const slotBaseTs = slot * 900;
    const date = new Date(slotBaseTs * 1000);
    let year = date.getFullYear();
    let month = date.getMonth() + 1;
    let day = date.getDate();
    let hour = date.getHours();
    let slotMinuteBase = Math.floor(date.getMinutes() / 15) * 15;
    let weekdayIndex = (date.getDay() + 6) % 7;

    try {
      const fmt = getDateTimeFormatter(timeZone);
      const parts = fmt.formatToParts(date);
      let wd = 'Mon';
      let minVal = 0;
      for (const p of parts) {
        if (p.type === 'year') year = Number(p.value);
        else if (p.type === 'month') month = Number(p.value);
        else if (p.type === 'day') day = Number(p.value);
        else if (p.type === 'hour') hour = Number(p.value);
        else if (p.type === 'minute') minVal = Number(p.value);
        else if (p.type === 'weekday') wd = p.value;
      }
      if (hour === 24) hour = 0;
      slotMinuteBase = Math.floor(minVal / 15) * 15;
      weekdayIndex = MON_FIRST_MAP[wd] ?? 0;
    } catch {
      // Fallback already populated from local Date
    }

    slotMeta = { year, month, day, hour, slotMinuteBase, weekdayIndex };
    if (zoneSlotCache.size > 6000) {
      zoneSlotCache.clear();
    }
    zoneSlotCache.set(cacheKey, slotMeta);
  }

  return {
    year: slotMeta.year,
    month: slotMeta.month,
    day: slotMeta.day,
    hour: slotMeta.hour,
    minute: slotMeta.slotMinuteBase + Math.floor(offsetInSlot / 60),
    second: offsetInSlot % 60,
    weekdayIndex: slotMeta.weekdayIndex,
  };
}

function getBucketMeta(
  tsSec: number,
  granularity: BreakdownGranularity,
  timeZone: string,
  language: AppLanguage
): { key: string; label: string; startTs: number; endTs: number } {
  const p = getZoneParts(tsSec, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');

  if (granularity === 'hour') {
    const startTs = tsSec - p.minute * 60 - p.second;
    const endTs = startTs + 3599;
    const key = `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}`;
    const label = `${pad(p.day)}.${pad(p.month)} · ${pad(p.hour)}:00–${pad((p.hour + 1) % 24)}:00`;
    return { key, label, startTs, endTs };
  }

  if (granularity === 'day') {
    const startTs = tsSec - p.hour * 3600 - p.minute * 60 - p.second;
    const endTs = startTs + 86399;
    const key = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
    const wd = WEEKDAY_SHORT[language][p.weekdayIndex] || '';
    const label = `${pad(p.day)}.${pad(p.month)}.${p.year} (${wd})`;
    return { key, label, startTs, endTs };
  }

  if (granularity === 'week') {
    const startOfDayTs = tsSec - p.hour * 3600 - p.minute * 60 - p.second;
    const startTs = startOfDayTs - p.weekdayIndex * 86400;
    const endTs = startTs + 7 * 86400 - 1;
    const monParts = getZoneParts(startTs + 43200, timeZone);
    const sunParts = getZoneParts(endTs - 43200, timeZone);
    const key = `W-${monParts.year}-${pad(monParts.month)}-${pad(monParts.day)}`;
    const label = `${pad(monParts.day)}.${pad(monParts.month)} – ${pad(sunParts.day)}.${pad(sunParts.month)}.${sunParts.year}`;
    return { key, label, startTs, endTs };
  }

  // month
  const startOfDayTs = tsSec - p.hour * 3600 - p.minute * 60 - p.second;
  const startTs = startOfDayTs - (p.day - 1) * 86400;
  const daysInMonth = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
  const endTs = startTs + daysInMonth * 86400 - 1;
  const key = `${p.year}-${pad(p.month)}`;
  const monthName = MONTH_NAMES[language][p.month - 1] || pad(p.month);
  const label = `${monthName} ${p.year}`;
  return { key, label, startTs, endTs };
}

/**
 * Groups samples into hourly, daily, weekly, or monthly summary rows (newest first),
 * computing energy (kWh), cost, runtime, and peak/average wattage for each period.
 */
export function computePeriodBreakdown(
  samples: PowerSample[],
  options: {
    startTs: number;
    endTs: number;
    granularity: BreakdownGranularity;
    timeZone?: string;
    tariffPerKwh?: number;
    pollIntervalSec?: number;
    language?: AppLanguage;
  }
): PeriodBreakdownRow[] {
  const timeZone = options.timeZone || 'Europe/Moscow';
  const tariffPerKwh = options.tariffPerKwh ?? 0;
  const pollIntervalSec = options.pollIntervalSec ?? 5;
  const language: AppLanguage = options.language === 'ru' ? 'ru' : 'en';

  const grouped = new Map<
    string,
    { label: string; startTs: number; endTs: number; samples: PowerSample[] }
  >();

  const slice = sliceSortedRange(samples, options.startTs, options.endTs);
  for (const s of slice) {
    if (s.ts < options.startTs || s.ts > options.endTs) continue;
    const meta = getBucketMeta(s.ts, options.granularity, timeZone, language);
    const existing = grouped.get(meta.key);
    if (existing) {
      existing.samples.push(s);
    } else {
      grouped.set(meta.key, {
        label: meta.label,
        startTs: meta.startTs,
        endTs: meta.endTs,
        samples: [s],
      });
    }
  }

  const rows: PeriodBreakdownRow[] = [];
  for (const [key, group] of grouped.entries()) {
    const stats = computePowerStats(
      group.samples,
      group.startTs,
      group.endTs,
      pollIntervalSec,
      tariffPerKwh
    );
    if (stats.samples === 0) continue;
    rows.push({
      key,
      label: group.label,
      startTs: group.startTs,
      endTs: group.endTs,
      samples: stats.samples,
      onTimeSec: stats.onTimeSec,
      onPct: stats.onPct,
      energyKwh: stats.energyKwh,
      cost: stats.cost,
      avgPowerOnW: stats.avgPowerOnW,
      peakPowerW: stats.peakPowerW,
    });
  }

  rows.sort((a, b) => b.startTs - a.startTs);
  return rows;
}
