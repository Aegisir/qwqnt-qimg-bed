import { QQ_UA, parseSetCookieHeaders } from '../shared/types.ts';

interface AuthDataResult {
  uin?: string | number;
  account?: string | number;
  mainAccount?: string | number;
}

interface ClientKeyResult {
  result?: number;
  errMsg?: string;
  clientKey?: string;
  keyIndex?: string | number;
  expireTime?: string | number;
}

interface PskeyCacheEntry {
  pskey: string;
  expiresAt: number;
}

export interface DomainAuth {
  uin: string;
  pskey: string;
  fromCache: boolean;
}

export type NtInvoker = <T>(
  preferredWcId: number,
  eventName: string,
  cmdName: string,
  payload: unknown[],
) => Promise<T>;

export interface AuthProviderDeps {
  invokeNt: NtInvoker;
  fetchFn?: typeof fetch;
  now?: () => number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_REDIRECT_HOPS = 5;

export function createAuthProvider({
  invokeNt,
  fetchFn = fetch,
  now = Date.now,
}: AuthProviderDeps) {
  const pskeyCache = new Map<string, PskeyCacheEntry>();
  const inFlight = new Map<string, Promise<DomainAuth>>();
  let uinCache: { value: string; expiresAt: number } | null = null;

  async function getSelfUin(wcId: number, forceRefresh = false): Promise<string> {
    if (!forceRefresh && uinCache && uinCache.expiresAt > now()) {
      return uinCache.value;
    }
    const res = await invokeNt<AuthDataResult>(wcId, 'GlobalDataApi', 'fetchAuthData', []);
    const uin = String(res?.uin ?? res?.account ?? res?.mainAccount ?? '').replace(/\D/g, '');
    if (uin) {
      uinCache = { value: uin, expiresAt: now() + DEFAULT_TTL_MS };
      return uin;
    }
    if (uinCache) return uinCache.value;
    throw new Error('Failed to fetch current QQ account uin');
  }

  async function exchangePskeyViaPtlogin(
    uin: string,
    clientKey: string,
    keyIndex: string,
    domain: string,
  ): Promise<string> {
    const u1 = encodeURIComponent(`https://${domain}/`);
    let url =
      `https://ssl.ptlogin2.qq.com/jump?ptlang=1033&clientuin=${uin}` +
      `&clientkey=${encodeURIComponent(clientKey)}&u1=${u1}&keyindex=${encodeURIComponent(keyIndex)}`;

    const jar = new Map<string, string>();
    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      const cookieHeader = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
      const res = await fetchFn(url, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': QQ_UA,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });

      const setCookies =
        typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      parseSetCookieHeaders(setCookies, jar);

      const pskey = jar.get('p_skey');
      if (pskey) return pskey;

      const location = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !location) break;
      url = new URL(location, url).toString();
    }

    throw new Error(`ptlogin2 did not return p_skey for ${domain}`);
  }

  async function fetchFreshAuth(wcId: number, uin: string, domain: string): Promise<DomainAuth> {
    const keyRes = await invokeNt<ClientKeyResult>(
      wcId,
      'ntApi',
      'nodeIKernelTicketService/forceFetchClientKey',
      ['', null],
    );
    if (keyRes?.result !== 0 || !keyRes.clientKey) {
      throw new Error(
        `forceFetchClientKey failed: ${keyRes?.errMsg || keyRes?.result || 'empty key'}`,
      );
    }

    const keyIndex = String(keyRes.keyIndex || '19');
    const pskey = await exchangePskeyViaPtlogin(uin, keyRes.clientKey, keyIndex, domain);

    const expireSec = Number(keyRes.expireTime);
    const ttlMs =
      Number.isFinite(expireSec) && expireSec > 60
        ? Math.min(expireSec * 1000 * 0.5, DEFAULT_TTL_MS)
        : DEFAULT_TTL_MS;
    pskeyCache.set(`${uin}:${domain}`, { pskey, expiresAt: now() + ttlMs });

    return { uin, pskey, fromCache: false };
  }

  async function getDomainAuth(
    wcId: number,
    domain: string,
    forceRefresh = false,
  ): Promise<DomainAuth> {
    const uin = await getSelfUin(wcId, forceRefresh);
    const cacheKey = `${uin}:${domain}`;

    if (!forceRefresh) {
      const cached = pskeyCache.get(cacheKey);
      if (cached && cached.expiresAt > now()) {
        return { uin, pskey: cached.pskey, fromCache: true };
      }
      const pending = inFlight.get(cacheKey);
      if (pending) return pending;
    } else {
      pskeyCache.delete(cacheKey);
    }

    const task = fetchFreshAuth(wcId, uin, domain).finally(() => {
      if (inFlight.get(cacheKey) === task) inFlight.delete(cacheKey);
    });
    inFlight.set(cacheKey, task);
    return task;
  }

  function reset(): void {
    uinCache = null;
    pskeyCache.clear();
    inFlight.clear();
  }

  return { getDomainAuth, reset };
}
