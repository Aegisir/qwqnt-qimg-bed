import { randomBytes } from 'node:crypto';
import {
  MAX_IMAGE_BYTES,
  QQ_UA,
  detectImageFormat,
  formatToMime,
  isDirectUploadFormat,
  normalizeQlogoUrl,
  toBlobPart,
  type ChannelMode,
  type UploadChannel,
  type UploadResult,
} from '../shared/types.ts';
import type { DomainAuth } from './auth.ts';

interface ChannelSpec {
  domain: string;
  url: string;
  buildCookie: (uin: string, pskey: string) => string;
  buildForm: (blob: Blob, filename: string) => FormData;
  extractUrl: (json: Record<string, unknown>) => string;
}

export interface UploaderDeps {
  getAuth: (wcId: number, domain: string, forceRefresh?: boolean) => Promise<DomainAuth>;
  fetchFn?: typeof fetch;
}

const CHANNELS: Record<UploadChannel, ChannelSpec> = {
  homework: {
    domain: 'qun.qq.com',
    url: 'https://qun.qq.com/cgi-bin/homework/upload/picture.fcg',
    buildCookie: (uin, pskey) => `uin=o${uin}; p_uin=o${uin}; p_skey=${pskey}`,
    buildForm: (blob, filename) => {
      const form = new FormData();
      form.append('hw_id', '1234567');
      form.append('file', blob, filename);
      return form;
    },
    extractUrl: (json) => {
      const data = json.data as { url?: string } | undefined;
      return String(json.retcode) === '0' && typeof data?.url === 'string' ? data.url : '';
    },
  },
  connect: {
    domain: 'connect.qq.com',
    url: 'https://cgi.connect.qq.com/qqconnectopen/upload_share_image',
    buildCookie: (uin, pskey) => `p_uin=o${uin}; p_skey=${pskey}`,
    buildForm: (blob, filename) => {
      const form = new FormData();
      form.append('share_image', blob, filename);
      form.append('type', '1');
      return form;
    },
    extractUrl: (json) => (typeof json.url === 'string' ? json.url : ''),
  },
};

export function buildSafeFilename(hint: string | undefined, ext: string): string {
  const leaf = (hint || '').split(/[\\/]/).pop() || '';
  const stem = leaf.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'qimg';
  return `${stem}_${randomBytes(3).toString('hex')}.${ext}`;
}

export function createUploader({ getAuth, fetchFn = fetch }: UploaderDeps) {
  async function postChannel(
    spec: ChannelSpec,
    bytes: Uint8Array,
    filename: string,
    mime: string,
    uin: string,
    pskey: string,
  ): Promise<string> {
    const blob = new Blob([toBlobPart(bytes)], { type: mime });
    const res = await fetchFn(spec.url, {
      method: 'POST',
      headers: {
        Cookie: spec.buildCookie(uin, pskey),
        Referer: 'https://qun.qq.com/',
        'User-Agent': QQ_UA,
      },
      body: spec.buildForm(blob, filename),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const json = (await res.json()) as Record<string, unknown>;
    const rawUrl = spec.extractUrl(json);
    if (!rawUrl) {
      throw new Error(`retcode=${json.retcode ?? 'unknown'} ${String(json.msg ?? '')}`.trim());
    }
    return normalizeQlogoUrl(rawUrl);
  }

  async function runChannel(
    wcId: number,
    channel: UploadChannel,
    bytes: Uint8Array,
    filename: string,
    mime: string,
  ): Promise<string> {
    const spec = CHANNELS[channel];
    const auth = await getAuth(wcId, spec.domain, false);
    try {
      return await postChannel(spec, bytes, filename, mime, auth.uin, auth.pskey);
    } catch (firstErr) {
      if (!auth.fromCache) throw firstErr;
      const fresh = await getAuth(wcId, spec.domain, true);
      return await postChannel(spec, bytes, filename, mime, fresh.uin, fresh.pskey);
    }
  }

  async function uploadBytes(
    wcId: number,
    bytes: Uint8Array,
    nameHint?: string,
    mode: ChannelMode = 'auto',
  ): Promise<UploadResult> {
    if (bytes.byteLength === 0) return { ok: false, error: '图片数据为空' };
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      return { ok: false, error: `图片超过 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB 限制` };
    }

    const fmt = detectImageFormat(bytes);
    if (!isDirectUploadFormat(fmt)) {
      return { ok: false, error: `不支持的图片格式: ${fmt}` };
    }

    const mime = formatToMime(fmt);
    const filename = buildSafeFilename(nameHint, fmt);
    const order: UploadChannel[] = mode === 'auto' ? ['homework', 'connect'] : [mode];
    const errors: string[] = [];

    for (const channel of order) {
      try {
        const url = await runChannel(wcId, channel, bytes, filename, mime);
        return { ok: true, url, channel, mime, size: bytes.byteLength };
      } catch (err) {
        errors.push(`${channel}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return { ok: false, error: errors.join(' | ') || '上传失败' };
  }

  return { uploadBytes };
}
