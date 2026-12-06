import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSafeFilename, createUploader } from '../src/main/uploader.ts';
import { MAX_IMAGE_BYTES } from '../src/shared/types.ts';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('buildSafeFilename sanitizes path traversal and caps stem length', () => {
  const safe = buildSafeFilename('../../my photo!@#$.png', 'png');
  assert.match(safe, /^myphoto_[0-9a-f]{6}\.png$/);

  const long = buildSafeFilename(`${'a'.repeat(80)}.jpg`, 'jpg');
  assert.match(long, /^a{32}_[0-9a-f]{6}\.jpg$/);

  const fallback = buildSafeFilename('中文图片.gif', 'gif');
  assert.match(fallback, /^qimg_[0-9a-f]{6}\.gif$/);
});

test('createUploader rejects empty, oversized, and unsupported formats before auth', async () => {
  let authCalls = 0;
  const uploader = createUploader({
    getAuth: async () => {
      authCalls++;
      return { uin: '10001', pskey: 'psk', fromCache: false };
    },
  });

  const empty = await uploader.uploadBytes(2, new Uint8Array(0));
  assert.equal(empty.ok, false);

  const big = await uploader.uploadBytes(2, new Uint8Array(MAX_IMAGE_BYTES + 1));
  assert.equal(big.ok, false);

  const webp = await uploader.uploadBytes(2, WEBP_BYTES);
  assert.equal(webp.ok, false);
  assert.equal(authCalls, 0);
});

test('createUploader uploads via Channel A and retries once on stale cached p_skey', async () => {
  let authRefreshCount = 0;
  let attempts = 0;

  const uploader = createUploader({
    getAuth: async (_wcId, domain, forceRefresh) => {
      assert.equal(domain, 'qun.qq.com');
      if (forceRefresh) {
        authRefreshCount++;
        return { uin: '10001', pskey: 'FRESH_PSK', fromCache: false };
      }
      return { uin: '10001', pskey: 'STALE_PSK', fromCache: true };
    },
    fetchFn: async (_input, init) => {
      attempts++;
      const cookie = new Headers(init?.headers).get('cookie') || '';
      const form = init?.body as FormData;
      assert.equal(form.get('hw_id'), '1234567');
      assert.ok(form.get('file') instanceof Blob);

      if (cookie.includes('STALE_PSK')) {
        return jsonResponse({ retcode: 100000, msg: 'not login' });
      }
      assert.ok(cookie.includes('FRESH_PSK'));
      return jsonResponse({ retcode: 0, data: { url: 'http://p.qpic.cn/homework/0/abc/' } });
    },
  });

  const res = await uploader.uploadBytes(2, PNG_BYTES, 'shot.png', 'auto');
  assert.equal(authRefreshCount, 1);
  assert.equal(attempts, 2);
  assert.deepEqual(res, {
    ok: true,
    url: 'https://p.qlogo.cn/homework/0/abc/',
    channel: 'homework',
    mime: 'image/png',
    size: PNG_BYTES.byteLength,
  });
});

test('createUploader falls back from Channel A to Channel C with dynamic extension', async () => {
  const seenDomains: string[] = [];

  const uploader = createUploader({
    getAuth: async (_wcId, domain) => {
      seenDomains.push(domain);
      return { uin: '10001', pskey: `PSK_${domain}`, fromCache: false };
    },
    fetchFn: async (input, init) => {
      const url = String(input);
      if (url.includes('picture.fcg')) {
        return new Response('server error', { status: 500 });
      }
      const form = init?.body as FormData;
      assert.equal(form.get('type'), '1');
      const file = form.get('share_image') as File;
      assert.ok(file.name.endsWith('.gif'));
      assert.equal(file.type, 'image/gif');
      return jsonResponse({ retcode: 0, url: 'http://p.qpic.cn/connect/0/demo/' });
    },
  });

  const res = await uploader.uploadBytes(2, GIF_BYTES, 'anim.gif', 'auto');
  assert.deepEqual(seenDomains, ['qun.qq.com', 'connect.qq.com']);
  assert.deepEqual(res, {
    ok: true,
    url: 'https://p.qlogo.cn/connect/0/demo/',
    channel: 'connect',
    mime: 'image/gif',
    size: GIF_BYTES.byteLength,
  });
});

test('createUploader honors pinned single-channel mode and aggregates dual errors', async () => {
  const uploader = createUploader({
    getAuth: async () => ({ uin: '10001', pskey: 'PSK', fromCache: false }),
    fetchFn: async (input) =>
      String(input).includes('picture.fcg')
        ? jsonResponse({ retcode: -1, msg: 'a_fail' })
        : jsonResponse({ retcode: -2, msg: 'c_fail' }),
  });

  const onlyA = await uploader.uploadBytes(2, PNG_BYTES, 'a.png', 'homework');
  assert.equal(onlyA.ok, false);
  assert.match(onlyA.error, /homework: retcode=-1 a_fail/);
  assert.doesNotMatch(onlyA.error, /connect:/);

  const both = await uploader.uploadBytes(2, PNG_BYTES, 'b.png', 'auto');
  assert.equal(both.ok, false);
  assert.match(both.error, /homework: retcode=-1 a_fail \| connect: retcode=-2 c_fail/);
});
