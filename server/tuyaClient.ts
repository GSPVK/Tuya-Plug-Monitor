import crypto from 'node:crypto';
import type { ScheduleTimer } from '../src/core/scheduleGuard.ts';

export type TuyaRegion = 'eu' | 'us' | 'cn' | 'in';

export interface TuyaCredentials {
  apiKey: string;
  apiSecret: string;
  deviceId: string;
  region: TuyaRegion;
}

export interface TuyaDeviceStatus {
  online: boolean;
  switch_1: boolean | null;
  cur_power: number;
  cur_voltage: number;
  cur_current: number;
  error: string | null;
  transientError?: boolean;
}

const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 700;

function isTransientNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = `${err.name} ${err.message}`.toLowerCase();
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('socket') ||
    msg.includes('network')
  );
}

async function fetchWithRetry(
  url: string,
  buildInit: () => RequestInit,
  maxRetries = 1
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        ...buildInit(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if ((res.status >= 500 || res.status === 429) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries && isTransientNetworkError(err)) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const REGION_HOSTS: Record<TuyaRegion, string> = {
  eu: 'https://openapi.tuyaeu.com',
  us: 'https://openapi.tuyaus.com',
  cn: 'https://openapi.tuyacn.com',
  in: 'https://openapi.tuyain.com',
};

function sha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

function hmacSha256Upper(secret: string, message: string): string {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex').toUpperCase();
}

export function hasValidCredentials(creds: Partial<TuyaCredentials>): boolean {
  const isClean = (v?: string) => Boolean(v && v.trim() && v.trim() !== '---');
  return isClean(creds.apiKey) && isClean(creds.apiSecret) && isClean(creds.deviceId);
}

export class TuyaCloudClient {
  private creds: TuyaCredentials;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private tokenPromise: Promise<string> | null = null;

  constructor(creds: TuyaCredentials) {
    this.creds = creds;
  }

  get ready(): boolean {
    return hasValidCredentials(this.creds);
  }

  updateCredentials(creds: TuyaCredentials): void {
    const changed =
      this.creds.apiKey !== creds.apiKey ||
      this.creds.apiSecret !== creds.apiSecret ||
      this.creds.region !== creds.region;
    this.creds = creds;
    if (changed) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      this.tokenPromise = null;
    }
  }

  private get baseUrl(): string {
    return REGION_HOSTS[this.creds.region] || REGION_HOSTS.eu;
  }

  private async ensureToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 60_000) {
      return this.accessToken;
    }
    if (this.tokenPromise) {
      return this.tokenPromise;
    }

    this.tokenPromise = (async () => {
      const pathWithQuery = '/v1.0/token?grant_type=1';
      const res = await fetchWithRetry(`${this.baseUrl}${pathWithQuery}`, () => {
        const t = Date.now().toString();
        const contentHash = sha256Hex('');
        const stringToSign = ['GET', contentHash, '', pathWithQuery].join('\n');
        const signStr = this.creds.apiKey + t + stringToSign;
        const sign = hmacSha256Upper(this.creds.apiSecret, signStr);
        return {
          method: 'GET',
          headers: {
            client_id: this.creds.apiKey,
            sign,
            t,
            sign_method: 'HMAC-SHA256',
          },
        };
      });

      const data = (await res.json()) as {
        success?: boolean;
        msg?: string;
        result?: { access_token?: string; expire_time?: number };
      };

      if (!data?.success || !data.result?.access_token) {
        throw new Error(data?.msg || 'Не удалось получить токен Tuya Cloud');
      }

      this.accessToken = data.result.access_token;
      const ttlSec = Number(data.result.expire_time ?? 7200);
      this.tokenExpiresAt = Date.now() + ttlSec * 1000;
      return this.accessToken;
    })();

    try {
      return await this.tokenPromise;
    } finally {
      this.tokenPromise = null;
    }
  }

  private async cloudRequest<T = unknown>(
    pathWithQuery: string,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    bodyObj?: unknown
  ): Promise<{ success: boolean; result?: T; msg?: string; code?: number }> {
    if (!this.ready) {
      return { success: false, msg: 'credentials_missing' };
    }

    const token = await this.ensureToken();
    const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : '';
    const contentHash = sha256Hex(bodyStr);
    const stringToSign = [method, contentHash, '', pathWithQuery].join('\n');

    const res = await fetchWithRetry(`${this.baseUrl}${pathWithQuery}`, () => {
      const t = Date.now().toString();
      const signStr = this.creds.apiKey + token + t + stringToSign;
      const sign = hmacSha256Upper(this.creds.apiSecret, signStr);
      const headers: Record<string, string> = {
        client_id: this.creds.apiKey,
        access_token: token,
        sign,
        t,
        sign_method: 'HMAC-SHA256',
      };
      if (bodyStr) {
        headers['Content-Type'] = 'application/json';
      }
      return {
        method,
        headers,
        body: bodyStr || undefined,
      };
    });

    const json = (await res.json()) as { success?: boolean; result?: T; msg?: string; code?: number };
    // Retry once on expired token error code 1010
    if (!json.success && json.code === 1010) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      return this.cloudRequest<T>(pathWithQuery, method, bodyObj);
    }

    return {
      success: Boolean(json.success),
      result: json.result,
      msg: json.msg,
      code: json.code,
    };
  }

  async getStatus(): Promise<TuyaDeviceStatus> {
    if (!this.ready) {
      return {
        online: false,
        switch_1: null,
        cur_power: 0,
        cur_voltage: 0,
        cur_current: 0,
        error: 'credentials_missing',
      };
    }

    try {
      const info = await this.cloudRequest<{ online?: boolean }>(
        `/v1.0/devices/${encodeURIComponent(this.creds.deviceId)}`
      );
      if (!info.success) {
        return {
          online: false,
          switch_1: null,
          cur_power: 0,
          cur_voltage: 0,
          cur_current: 0,
          error: info.msg || 'Ошибка чтения устройства Tuya',
          transientError: true,
        };
      }

      const online = Boolean(info.result?.online);
      const dps: Record<string, unknown> = {};

      if (online) {
        const statusRes = await this.cloudRequest<Array<{ code: string; value: unknown }>>(
          `/v1.0/iot-03/devices/${encodeURIComponent(this.creds.deviceId)}/status`
        );
        if (!statusRes.success) {
          return {
            online: false,
            switch_1: null,
            cur_power: 0,
            cur_voltage: 0,
            cur_current: 0,
            error: statusRes.msg || 'Ошибка чтения статуса Tuya',
            transientError: true,
          };
        }
        if (Array.isArray(statusRes.result)) {
          for (const dp of statusRes.result) {
            dps[dp.code] = dp.value;
          }
        }
      }

      return {
        online,
        switch_1: typeof dps.switch_1 === 'boolean' ? dps.switch_1 : null,
        cur_power: Number(dps.cur_power ?? 0) / 10,
        cur_voltage: Number(dps.cur_voltage ?? 0) / 10,
        cur_current: Number(dps.cur_current ?? 0) / 1000,
        error: null,
        transientError: false,
      };
    } catch (err) {
      return {
        online: false,
        switch_1: null,
        cur_power: 0,
        cur_voltage: 0,
        cur_current: 0,
        error: err instanceof Error ? err.message : 'Сетевая ошибка Tuya',
        transientError: true,
      };
    }
  }

  async toggleSwitch(turnOn: boolean): Promise<{ success: boolean; msg?: string }> {
    if (!this.ready) {
      return { success: false, msg: 'credentials_missing' };
    }
    try {
      return await this.cloudRequest(
        `/v1.0/iot-03/devices/${encodeURIComponent(this.creds.deviceId)}/commands`,
        'POST',
        { commands: [{ code: 'switch_1', value: turnOn }] }
      );
    } catch (err) {
      return { success: false, msg: err instanceof Error ? err.message : 'Ошибка команды' };
    }
  }

  async getTimers(): Promise<{ ok: boolean; timers: ScheduleTimer[]; error?: string }> {
    if (!this.ready) {
      return { ok: false, timers: [], error: 'credentials_missing' };
    }

    let lastError: string | undefined;

    try {
      const v1 = await this.cloudRequest<Array<Record<string, unknown>>>(
        `/v1.0/devices/${encodeURIComponent(this.creds.deviceId)}/timers`
      );
      if (v1.success && Array.isArray(v1.result)) {
        const timers: ScheduleTimer[] = [];
        for (const item of v1.result) {
          if (Array.isArray(item.groups)) {
            for (const g of item.groups as Array<{ timers?: ScheduleTimer[] }>) {
              if (Array.isArray(g.timers)) {
                for (const t of g.timers) {
                  timers.push(this.normalizeTimer(t));
                }
              }
            }
          } else {
            timers.push(this.normalizeTimer(item as unknown as ScheduleTimer));
          }
        }
        if (timers.length > 0) {
          return { ok: true, timers };
        }
      } else if (!v1.success) {
        lastError = v1.msg;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'v1.0 timers error';
    }

    try {
      const v2 = await this.cloudRequest<ScheduleTimer[]>(
        `/v2.0/cloud/timer/device/${encodeURIComponent(this.creds.deviceId)}`
      );
      if (v2.success && Array.isArray(v2.result)) {
        return { ok: true, timers: v2.result.map((t) => this.normalizeTimer(t)) };
      }
      lastError = v2.msg || lastError;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'v2.0 timers error';
    }

    return { ok: false, timers: [], error: lastError || 'Не удалось загрузить расписания' };
  }

  private normalizeTimer(raw: ScheduleTimer): ScheduleTimer {
    const id = String(raw.timer_id || raw.id || '');
    return {
      ...raw,
      id,
      timer_id: id,
      alias_name: raw.alias_name || 'Расписание',
      time: raw.time || '00:00',
      loops: raw.loops || '0000000',
      functions: Array.isArray(raw.functions) ? raw.functions : [],
      enabled: raw.enabled !== false,
    };
  }

  async addTimer(timer: {
    alias_name: string;
    time: string;
    timezone_id: string;
    loops: string;
    functions: Array<{ code: string; value: boolean }>;
  }): Promise<{ success: boolean; msg?: string }> {
    return this.cloudRequest(
      `/v2.0/cloud/timer/device/${encodeURIComponent(this.creds.deviceId)}`,
      'POST',
      timer
    );
  }

  async deleteTimer(timerId: string): Promise<{ success: boolean; msg?: string }> {
    return this.cloudRequest(
      `/v2.0/cloud/timer/device/${encodeURIComponent(this.creds.deviceId)}?timer_ids=${encodeURIComponent(timerId)}`,
      'DELETE'
    );
  }
}
