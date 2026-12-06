import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeAppImgPath,
  detectImageFormat,
  extractAppImgSrc,
  formatOutputLink,
  formatToMime,
  isDirectUploadFormat,
  normalizeQlogoUrl,
  parseSetCookieHeaders,
  toBlobPart,
} from '../src/shared/types.ts';

test('detectImageFormat identifies PNG, JPEG, GIF, WebP and unknown bytes', () => {
  assert.equal(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])), 'png');
  assert.equal(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(detectImageFormat(new Uint8Array([0x47, 0x49, 0x46, 0x38])), 'gif');
  assert.equal(
    detectImageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    'webp',
  );
  assert.equal(detectImageFormat(new Uint8Array([0x42, 0x4d, 0x00, 0x00])), 'bin');

  assert.equal(isDirectUploadFormat('png'), true);
  assert.equal(isDirectUploadFormat('jpg'), true);
  assert.equal(isDirectUploadFormat('gif'), true);
  assert.equal(isDirectUploadFormat('webp'), false);
  assert.equal(formatToMime('jpg'), 'image/jpeg');
});

test('toBlobPart avoids copying full ArrayBuffer views and slices subarrays cleanly', () => {
  const full = new Uint8Array([1, 2, 3, 4]);
  assert.equal(toBlobPart(full), full.buffer);

  const sub = full.subarray(1, 3);
  const sliced = toBlobPart(sub);
  assert.notEqual(sliced, full.buffer);
  assert.deepEqual(new Uint8Array(sliced), new Uint8Array([2, 3]));
});

test('normalizeQlogoUrl upgrades p.qpic.cn and http schemes to https://p.qlogo.cn', () => {
  assert.equal(
    normalizeQlogoUrl('http://p.qpic.cn/homework/0/abc/'),
    'https://p.qlogo.cn/homework/0/abc/',
  );
  assert.equal(
    normalizeQlogoUrl('//p.qpic.cn/homework/0/xyz/'),
    'https://p.qlogo.cn/homework/0/xyz/',
  );
  assert.equal(
    normalizeQlogoUrl('p.qpic.cn/homework/0/no-scheme/'),
    'https://p.qlogo.cn/homework/0/no-scheme/',
  );
  assert.equal(
    normalizeQlogoUrl('https://p.qlogo.cn/homework/0/already/'),
    'https://p.qlogo.cn/homework/0/already/',
  );
  assert.equal(normalizeQlogoUrl('   '), '');
});

test('formatOutputLink formats url, markdown, and html safely', () => {
  const url = 'https://p.qlogo.cn/homework/0/test/';
  assert.equal(formatOutputLink(url, 'url'), url);
  assert.equal(formatOutputLink(url, 'markdown', 'demo[1]'), `![demo1](${url})`);
  assert.equal(formatOutputLink(url, 'html', 'a"b'), `<img src="${url}" alt="ab" />`);
});

test('decodeAppImgPath decodes Windows and POSIX appimg URLs', () => {
  assert.equal(
    decodeAppImgPath('appimg://d:/Users/Admin/Tencent%20Files/a.jpg?t=1'),
    'd:/Users/Admin/Tencent Files/a.jpg',
  );
  assert.equal(
    decodeAppImgPath('appimg:///D:/Pics/hello%20world.png'),
    'D:/Pics/hello world.png',
  );
  assert.equal(decodeAppImgPath('https://example.com/a.png'), null);
});

test('parseSetCookieHeaders extracts non-empty cookies including p_skey', () => {
  const jar = new Map<string, string>();
  parseSetCookieHeaders(
    [
      'skey=@abc123; Path=/; Domain=.qq.com',
      'p_skey=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'p_skey=real_pskey_value_xyz; Path=/; Domain=qun.qq.com; HttpOnly',
    ],
    jar,
  );
  assert.equal(jar.get('skey'), '@abc123');
  assert.equal(jar.get('p_skey'), 'real_pskey_value_xyz');
});

test('extractAppImgSrc reads appimg URLs from uri-list or html drag payloads', () => {
  assert.equal(
    extractAppImgSrc('# comment\nappimg://d:/Pics/a.jpg\n', ''),
    'appimg://d:/Pics/a.jpg',
  );
  assert.equal(
    extractAppImgSrc('', '<img class="pic" src="appimg://d:/Pics/b.gif" />'),
    'appimg://d:/Pics/b.gif',
  );
  assert.equal(extractAppImgSrc('https://example.com/a.png', '<p>text</p>'), null);
});
