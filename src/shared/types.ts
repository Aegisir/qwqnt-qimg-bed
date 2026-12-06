export type ChannelMode = 'auto' | 'homework' | 'connect';
export type OutputFormat = 'url' | 'markdown' | 'html';
export type IconPosition = 'chat' | 'top' | 'hidden';
export type UploadChannel = 'homework' | 'connect';
export type ImageFormat = 'png' | 'jpg' | 'gif' | 'webp' | 'bin';

export interface QimgConfig {
  channelMode: ChannelMode;
  outputFormat: OutputFormat;
  autoCopy: boolean;
  iconPosition: IconPosition;
  showContextMenu: boolean;
}

export type QimgConfigPatch = Partial<QimgConfig>;

export const DEFAULT_CONFIG: QimgConfig = {
  channelMode: 'auto',
  outputFormat: 'url',
  autoCopy: true,
  iconPosition: 'chat',
  showContextMenu: true,
};

export type UploadResult =
  | {
      ok: true;
      url: string;
      channel: UploadChannel;
      mime: string;
      size: number;
    }
  | {
      ok: false;
      error: string;
      needsTranscode?: true;
      bytes?: Uint8Array;
      name?: string;
    };

export interface HistoryItem {
  url: string;
  channel: UploadChannel;
  name: string;
  createdAt: number;
}

export interface QimgBedAPI {
  getConfig: () => Promise<QimgConfig>;
  setConfig: (patch: QimgConfigPatch) => void;
  onConfigChange: (listener: (config: QimgConfig) => void) => () => void;
  getHistory: () => Promise<HistoryItem[]>;
  clearHistory: () => void;
  onHistoryChange: (listener: (items: HistoryItem[]) => void) => () => void;
  uploadBytes: (bytes: Uint8Array, name?: string, mode?: ChannelMode) => Promise<UploadResult>;
  uploadFile: (filePath: string, mode?: ChannelMode) => Promise<UploadResult>;
  uploadClipboard: (mode?: ChannelMode) => Promise<UploadResult>;
  copyText: (text: string) => void;
}

export const PLUGIN_ID = 'qwqnt-qimg-bed';
export const PLUGIN_DISPLAY_NAME = 'QLogo-Img';
export const HISTORY_STORAGE_ID = 'qwqnt-qimg-bed-history';
export const MAX_HISTORY = 50;
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
export const QQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) QQ/9.9.36 Chrome/144.0.0.0 Safari/537.36';

export function toBlobPart(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function detectImageFormat(bytes: Uint8Array): ImageFormat {
  if (bytes.length < 4) return 'bin';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return 'bin';
}

export function isDirectUploadFormat(fmt: ImageFormat): fmt is 'png' | 'jpg' | 'gif' {
  return fmt === 'png' || fmt === 'jpg' || fmt === 'gif';
}

export function formatToMime(fmt: ImageFormat): string {
  switch (fmt) {
    case 'png':
      return 'image/png';
    case 'jpg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

export function normalizeQlogoUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return '';
  url = url.replace(/p\.qpic\.cn/i, 'p.qlogo.cn');
  if (url.startsWith('//')) return `https:${url}`;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) return `https://${url}`;
  return url.replace(/^http:\/\//i, 'https://');
}

export function formatOutputLink(url: string, format: OutputFormat, alt = 'image'): string {
  const safeAlt = alt.replace(/[\r\n"[\]]/g, '').trim() || 'image';
  if (format === 'markdown') return `![${safeAlt}](${url})`;
  if (format === 'html') return `<img src="${url}" alt="${safeAlt}" />`;
  return url;
}

export function decodeAppImgPath(src: string): string | null {
  if (!/^appimg:\/\//i.test(src)) return null;
  let path = src.replace(/^appimg:\/\//i, '').split(/[?#]/, 1)[0] || '';
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  // Normalize Windows drive URLs such as /d:/Users/... -> d:/Users/...
  if (/^\/[a-zA-Z]:\//.test(path)) path = path.slice(1);
  return path || null;
}

export function extractAppImgSrc(uriList: string, html: string): string | null {
  for (const line of uriList.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && /^appimg:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  const match = html.match(/src=["'](appimg:\/\/[^"']+)["']/i);
  return match?.[1] ?? null;
}

export function parseSetCookieHeaders(headers: string[], jar: Map<string, string>): void {
  for (const raw of headers) {
    const firstPair = raw.split(';', 1)[0]?.trim();
    if (!firstPair) continue;
    const eqIdx = firstPair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPair.slice(0, eqIdx).trim();
    const value = firstPair.slice(eqIdx + 1).trim();
    if (value) jar.set(name, value);
  }
}
