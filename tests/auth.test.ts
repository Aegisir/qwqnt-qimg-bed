import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthProvider, type NtInvoker } from '../src/main/auth.ts';

function mockResponse(status: number, headers: Record<string, string | string[]>): Response {
  const h = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else {
      h.set(k, v);
    }
  }
  return new Response(null, { status, headers: h });
}

test('createAuthProvider exchanges clientKey via multi-hop ptlogin2 and caches with zero hot IPC', async () => {
  let ipcCalls = 0;
  let fetchCalls = 0;
  let nowMs = 1_000_000;

  const invokeNt: NtInvoker = async (_wcId, eventName, cmdName) => {
    ipcCalls++;
    if (eventName === 'GlobalDataApi' && cmdName === 'fetchAuthData') {
      return { uin: '10001' } as never;
    }
    if (cmdName === 'nodeIKernelTicketService/forceFetchClientKey') {
      return { result: 0, clientKey: 'CK_TOKEN', keyIndex: 19, expireTime: 1800 } as never;
    }
    throw new Error(`unexpected ipc: ${cmdName}`);
  };

  const fetchFn: typeof fetch = async (input, init) => {
    fetchCalls++;
    const url = String(input);
    const cookie = new Headers(init?.headers).get('cookie') || '';
    if (url.startsWith('https://ssl.ptlogin2.qq.com/jump')) {
      return mockResponse(302, {
        location: '/check_sig?sig=1',
        'set-cookie': 'skey=@init; Path=/',
      });
    }
    if (url === 'https://ssl.ptlogin2.qq.com/check_sig?sig=1') {
      assert.ok(cookie.includes('skey=@init'));
      return mockResponse(302, {
        location: 'https://qun.qq.com/',
        'set-cookie': ['p_skey=PSK_QUN_123; Domain=qun.qq.com; HttpOnly'],
      });
    }
    throw new Error(`unexpected url: ${url}`);
  };

  const auth = createAuthProvider({ invokeNt, fetchFn, now: () => nowMs });

  const first = await auth.getDomainAuth(2, 'qun.qq.com');
  assert.deepEqual(first, { uin: '10001', pskey: 'PSK_QUN_123', fromCache: false });
  assert.equal(ipcCalls, 2);
  assert.equal(fetchCalls, 2);

  // Warm cache hit should make 0 IPC and 0 network calls
  const second = await auth.getDomainAuth(2, 'qun.qq.com');
  assert.deepEqual(second, { uin: '10001', pskey: 'PSK_QUN_123', fromCache: true });
  assert.equal(ipcCalls, 2);
  assert.equal(fetchCalls, 2);

  // TTL expiry forces refresh
  nowMs += 11 * 60 * 1000;
  const third = await auth.getDomainAuth(2, 'qun.qq.com');
  assert.equal(third.fromCache, false);
  assert.equal(ipcCalls, 4);
  assert.equal(fetchCalls, 4);

  // Account switch reset invalidates both UIN and pskey caches
  auth.reset();
  const fourth = await auth.getDomainAuth(2, 'qun.qq.com');
  assert.equal(fourth.fromCache, false);
  assert.equal(ipcCalls, 6);
});

test('createAuthProvider coalesces concurrent getDomainAuth calls via single-flight', async () => {
  let keyCalls = 0;
  const invokeNt: NtInvoker = async (_wcId, eventName, cmdName) => {
    if (eventName === 'GlobalDataApi') return { uin: '20002' } as never;
    if (cmdName === 'nodeIKernelTicketService/forceFetchClientKey') {
      keyCalls++;
      await new Promise((r) => setTimeout(r, 15));
      return { result: 0, clientKey: 'CK_CONCURRENT', keyIndex: 19, expireTime: 1800 } as never;
    }
    throw new Error(cmdName);
  };

  const fetchFn: typeof fetch = async () =>
    mockResponse(302, { 'set-cookie': 'p_skey=PSK_SHARED; Path=/' });

  const auth = createAuthProvider({ invokeNt, fetchFn });
  const results = await Promise.all([
    auth.getDomainAuth(2, 'qun.qq.com'),
    auth.getDomainAuth(2, 'qun.qq.com'),
    auth.getDomainAuth(2, 'qun.qq.com'),
  ]);

  assert.equal(keyCalls, 1);
  for (const r of results) {
    assert.equal(r.pskey, 'PSK_SHARED');
    assert.equal(r.uin, '20002');
  }
});

test('createAuthProvider surfaces clear errors on ticket failure or missing p_skey', async () => {
  const failTicket: NtInvoker = async (_wcId, eventName) =>
    (eventName === 'GlobalDataApi' ? { uin: '30003' } : { result: 1003, errMsg: 'denied' }) as never;

  const authFail = createAuthProvider({ invokeNt: failTicket });
  await assert.rejects(() => authFail.getDomainAuth(2, 'qun.qq.com'), /forceFetchClientKey failed: denied/);

  const okTicket: NtInvoker = async (_wcId, eventName) =>
    (eventName === 'GlobalDataApi'
      ? { uin: '30003' }
      : { result: 0, clientKey: 'CK', keyIndex: 19 }) as never;
  const noCookieFetch: typeof fetch = async () => mockResponse(200, {});

  const authNoPskey = createAuthProvider({ invokeNt: okTicket, fetchFn: noCookieFetch });
  await assert.rejects(
    () => authNoPskey.getDomainAuth(2, 'connect.qq.com'),
    /ptlogin2 did not return p_skey for connect\.qq\.com/,
  );
});
