import {
  decodeAppImgPath,
  detectImageFormat,
  extractAppImgSrc,
  formatOutputLink,
  isDirectUploadFormat,
  toBlobPart,
  type ChannelMode,
  type QimgConfig,
  type UploadResult,
} from '../shared/types.ts';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function injectStyle(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = css;
  document.head.append(style);
}

export function findChatImage(target: EventTarget | null): HTMLImageElement | null {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  return (
    el.closest<HTMLImageElement>('.pic-element img, .image-content img') ??
    el.closest('.pic-element')?.querySelector<HTMLImageElement>('img') ??
    null
  );
}

export async function transcodeToPng(source: Blob | Uint8Array): Promise<Uint8Array> {
  const blob = source instanceof Blob ? source : new Blob([toBlobPart(source)]);
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export async function prepareUploadBytes(source: Blob | Uint8Array): Promise<Uint8Array> {
  const raw = source instanceof Blob ? new Uint8Array(await source.arrayBuffer()) : source;
  const fmt = detectImageFormat(raw);
  return isDirectUploadFormat(fmt) ? raw : transcodeToPng(raw);
}

export async function uploadBlob(
  blob: Blob,
  name?: string,
  mode?: ChannelMode,
): Promise<UploadResult> {
  try {
    const bytes = await prepareUploadBytes(blob);
    return await window.qimgBed.uploadBytes(bytes, name, mode);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function uploadLocalPath(
  localPath: string,
  mode?: ChannelMode,
): Promise<UploadResult> {
  const res = await window.qimgBed.uploadFile(localPath, mode);
  if (!res.ok && res.needsTranscode && res.bytes) {
    try {
      const png = await transcodeToPng(res.bytes);
      return await window.qimgBed.uploadBytes(png, res.name, mode);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return res;
}

export async function uploadImageElement(
  img: HTMLImageElement,
  mode?: ChannelMode,
): Promise<UploadResult> {
  const localPath = decodeAppImgPath(img.getAttribute('src') || img.src || '');
  if (localPath) return uploadLocalPath(localPath, mode);

  // Fallback for non-local images rendered directly in DOM
  if (!img.complete || img.naturalWidth === 0) {
    return { ok: false, error: '图片尚未加载完成' };
  }
  try {
    const canvas = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, error: 'Canvas 上下文不可用' };
    ctx.drawImage(img, 0, 0);
    const pngBlob = await canvas.convertToBlob({ type: 'image/png' });
    return await window.qimgBed.uploadBytes(
      new Uint8Array(await pngBlob.arrayBuffer()),
      'chat.png',
      mode,
    );
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function uploadDropped(
  dt: DataTransfer | null,
  draggedImg: HTMLImageElement | null,
  mode?: ChannelMode,
): Promise<{ result: UploadResult; name: string } | null> {
  const file = dt?.files?.[0];
  if (file) {
    return { result: await uploadBlob(file, file.name, mode), name: file.name };
  }
  if (draggedImg) {
    return { result: await uploadImageElement(draggedImg, mode), name: 'chat.png' };
  }
  const appImgSrc = extractAppImgSrc(
    dt?.getData('text/uri-list') || '',
    dt?.getData('text/html') || '',
  );
  const localPath = appImgSrc ? decodeAppImgPath(appImgSrc) : null;
  if (localPath) {
    const name = localPath.split(/[\\/]/).pop() || 'chat.png';
    return { result: await uploadLocalPath(localPath, mode), name };
  }
  return null;
}

export async function uploadClipboardImage(mode?: ChannelMode): Promise<UploadResult> {
  // Prefer Web Clipboard API first to preserve animated GIFs and original encodings
  try {
    const items = await navigator.clipboard?.read?.();
    if (items) {
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          return await uploadBlob(blob, 'clipboard.png', mode);
        }
      }
    }
  } catch {
    // Fall through to Electron native clipboard reader when Web API is unavailable or denied
  }
  return window.qimgBed.uploadClipboard(mode);
}

export async function runQuickUpload(
  task: () => Promise<{ result: UploadResult; name: string } | null>,
  config: QimgConfig,
): Promise<void> {
  showToast('正在上传图片…');
  const outcome = await task();
  if (!outcome) {
    showToast('未识别到可上传的图片');
    return;
  }
  notifyUploadResult(outcome.result, config, outcome.name);
}

const TOAST_DURATION_MS = 2200;
const TOAST_LEAVE_MS = 80;

let toastHideTimer: number | undefined;
let toastRemoveTimer: number | undefined;

export function showToast(message: string): void {
  window.clearTimeout(toastHideTimer);
  window.clearTimeout(toastRemoveTimer);

  // Use a dedicated .q-toast host so we inherit native styles without colliding with Vue's toast root
  let host = document.getElementById('qimg-bed-toast');
  let item = host?.querySelector<HTMLDivElement>('.q-toast-item') ?? null;
  let content = item?.querySelector<HTMLSpanElement>('.q-toast__content') ?? null;

  if (!host || !item || !content) {
    host?.remove();
    host = document.createElement('div');
    host.id = 'qimg-bed-toast';
    host.className = 'q-toast';
    host.style.cssText = 'position:fixed;z-index:var(--z-index-toast, 6000);pointer-events:none;';

    item = document.createElement('div');
    item.className = 'q-toast-item q-toast-item--no-icon q-toast-transition-enter-active';

    content = document.createElement('span');
    content.className = 'q-toast__content';
    item.append(content);
    host.append(item);
    document.body.append(host);
  } else if (item.classList.contains('q-toast-transition-leave-active')) {
    item.classList.remove('q-toast-transition-leave-active');
    item.classList.add('q-toast-transition-enter-active');
  }

  content.textContent = message;

  const currentHost = host;
  const currentItem = item;
  toastHideTimer = window.setTimeout(() => {
    currentItem.classList.remove('q-toast-transition-enter-active');
    currentItem.classList.add('q-toast-transition-leave-active');
    toastRemoveTimer = window.setTimeout(() => currentHost.remove(), TOAST_LEAVE_MS);
  }, TOAST_DURATION_MS);
}

export function renderImageUploadIcon(size: number, className = 'q-svg-icon q-icon'): string {
  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="width:${size}px;height:${size}px"><path d="M11 20.5H5.5a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3V12"/><circle cx="8.5" cy="9" r="1.4"/><path d="m2.8 16.5 4.4-4.2a1.6 1.6 0 0 1 2.2 0l3.1 3"/><path d="M18 21v-6.5"/><path d="m15.2 17.3 2.8-2.8 2.8 2.8"/></svg>`;
}

export function notifyUploadResult(
  result: UploadResult,
  config: QimgConfig,
  name = 'image',
): void {
  if (!result.ok) {
    showToast(`上传失败：${result.error}`);
    return;
  }
  const formatted = formatOutputLink(result.url, config.outputFormat, name);
  if (config.autoCopy) {
    window.qimgBed.copyText(formatted);
    showToast('上传成功，直链已复制');
  } else {
    showToast(`上传成功：${result.url}`);
  }
}

const TIP_DELAY_MS = 250;
const TIP_GAP = 4;
const TIP_EDGE_PAD = 8;

let tipEl: HTMLDivElement | null = null;
let tipTimer: number | undefined;
let tipAnchor: HTMLElement | null = null;
let tipGlobalsBound = false;

export function hideNativeTooltip(): void {
  window.clearTimeout(tipTimer);
  tipTimer = undefined;
  tipAnchor = null;
  tipEl?.remove();
  tipEl = null;
}

function showNativeTooltip(anchor: HTMLElement): void {
  const text = anchor.dataset.qimgTip;
  if (!text || !anchor.isConnected) return;

  tipEl?.remove();
  const el = document.createElement('div');
  const maxWidth = anchor.dataset.qimgTipMax;
  // Reuse QQNT's built-in tooltip classes so colors, border, and shadow match the native theme
  el.className = maxWidth
    ? 'q-tooltips-v2 q-tooltips-v2--small q-tooltips-v2--with-max-width q-float-card'
    : 'q-tooltips-v2 q-tooltips-v2--small q-float-card';
  el.style.zIndex = '2000';
  el.style.pointerEvents = 'none';
  if (maxWidth) {
    el.style.setProperty('--max-width', maxWidth);
    el.style.whiteSpace = 'pre-wrap';
    el.style.wordBreak = 'break-all';
    el.style.textAlign = 'left';
  }
  el.textContent = text;
  document.body.append(el);
  tipEl = el;

  const rect = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const preferBottom = anchor.dataset.qimgTipPos === 'bottom';
  const above = rect.top - h - TIP_GAP;
  const below = rect.bottom + TIP_GAP;
  const preferredTop = preferBottom
    ? below + h <= window.innerHeight - TIP_EDGE_PAD || above < TIP_EDGE_PAD
      ? below
      : above
    : above >= TIP_EDGE_PAD || below + h > window.innerHeight - TIP_EDGE_PAD
      ? above
      : below;
  const left = clamp(
    rect.left + (rect.width - w) / 2,
    TIP_EDGE_PAD,
    Math.max(TIP_EDGE_PAD, window.innerWidth - w - TIP_EDGE_PAD),
  );
  const top = clamp(
    preferredTop,
    TIP_EDGE_PAD,
    Math.max(TIP_EDGE_PAD, window.innerHeight - h - TIP_EDGE_PAD),
  );
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

export function bindNativeTooltips(root: HTMLElement): void {
  if (!tipGlobalsBound) {
    tipGlobalsBound = true;
    window.addEventListener('blur', hideNativeTooltip);
    window.addEventListener('scroll', hideNativeTooltip, true);
  }

  root.addEventListener('mouseover', (event) => {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-qimg-tip]')
        : null;
    if (!target || !root.contains(target) || target === tipAnchor) return;
    hideNativeTooltip();
    tipAnchor = target;
    tipTimer = window.setTimeout(() => showNativeTooltip(target), TIP_DELAY_MS);
  });

  root.addEventListener('mouseout', (event) => {
    if (!tipAnchor) return;
    const related = event.relatedTarget;
    if (related instanceof Node && tipAnchor.contains(related)) return;
    hideNativeTooltip();
  });

  root.addEventListener('mousedown', hideNativeTooltip);
  root.addEventListener('dragstart', hideNativeTooltip);
}
