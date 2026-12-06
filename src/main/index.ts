import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { clipboard, ipcMain, webContents, type WebContents } from 'electron';
import {
  MAX_IMAGE_BYTES,
  detectImageFormat,
  isDirectUploadFormat,
  type ChannelMode,
  type QimgConfigPatch,
  type UploadResult,
} from '../shared/types.ts';
import { createAuthProvider } from './auth.ts';
import { createStore } from './store.ts';
import { createUploader } from './uploader.ts';

function broadcast(channel: string, payload: unknown): void {
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed()) wc.send(channel, payload);
  }
}

function resolveNtTarget(preferredWcId: number): { wc: WebContents; wcId: number } | null {
  const preferred = webContents.fromId(preferredWcId);
  if (
    preferred &&
    !preferred.isDestroyed() &&
    ipcMain.listeners(`RM_IPCFROM_RENDERER${preferredWcId}`).length > 0
  ) {
    return { wc: preferred, wcId: preferredWcId };
  }
  for (const wc of webContents.getAllWebContents()) {
    if (!wc.isDestroyed() && ipcMain.listeners(`RM_IPCFROM_RENDERER${wc.id}`).length > 0) {
      return { wc, wcId: wc.id };
    }
  }
  return null;
}

function invokeNt<T>(
  preferredWcId: number,
  eventName: string,
  cmdName: string,
  payload: unknown[],
  timeoutMs = 5000,
): Promise<T> {
  const target = resolveNtTarget(preferredWcId);
  if (!target) return Promise.reject(new Error(`${cmdName}: NT IPC unavailable`));

  const { wc, wcId } = target;
  const listeners = ipcMain.listeners(`RM_IPCFROM_RENDERER${wcId}`);
  const callbackId = randomUUID();

  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error(`${cmdName}: timed out`));
    }, timeoutMs);

    const unsubscribe = IpcInterceptor.interceptIpcSend(
      (channel: string, info: { callbackId?: string } | undefined, result: T) => {
        if (channel !== `RM_IPCFROM_MAIN${wcId}` || info?.callbackId !== callbackId) {
          return { action: 'pass' };
        }
        clearTimeout(timer);
        unsubscribe();
        resolve(result);
        return { action: 'block' };
      },
    );

    const fakeEvent = { sender: wc, reply: wc.send.bind(wc) };
    for (const listener of listeners) {
      try {
        (listener as (...args: unknown[]) => void)(
          fakeEvent,
          { peerId: wcId, callbackId, type: 'request', eventName },
          { cmdName, cmdType: 'invoke', payload },
        );
      } catch (err) {
        clearTimeout(timer);
        unsubscribe();
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
    }
  });
}

const store = createStore({
  read: (id, fallback) => PluginSettings.main.readConfig(id, fallback),
  write: (id, value) => PluginSettings.main.writeConfig(id, value),
});
const auth = createAuthProvider({ invokeNt });
const uploader = createUploader({ getAuth: auth.getDomainAuth });

// Clear cached credentials when switching QQ accounts
IpcInterceptor.onIpcSendEvents('nodeIKernelSessionListener/onSessionInitComplete', () => {
  auth.reset();
});

function finalizeUpload(result: UploadResult, name?: string): UploadResult {
  if (store.recordUpload(result, name)) {
    broadcast('qimg-bed:history-changed', store.getHistory());
  }
  return result;
}

ipcMain.handle('qimg-bed:get-config', () => store.getConfig());

ipcMain.on('qimg-bed:set-config', (_event, patch?: QimgConfigPatch) => {
  broadcast('qimg-bed:config-changed', store.updateConfig(patch));
});

ipcMain.handle('qimg-bed:get-history', () => store.getHistory());

ipcMain.on('qimg-bed:clear-history', () => {
  if (store.clearHistory()) {
    broadcast('qimg-bed:history-changed', store.getHistory());
  }
});

ipcMain.on('qimg-bed:copy-text', (_event, text: string) => {
  if (typeof text === 'string' && text.length > 0) {
    clipboard.writeText(text);
  }
});

ipcMain.handle(
  'qimg-bed:upload-bytes',
  async (
    event,
    payload: { bytes: Uint8Array; name?: string; mode?: ChannelMode },
  ): Promise<UploadResult> => {
    const bytes = payload?.bytes instanceof Uint8Array
      ? payload.bytes
      : new Uint8Array(payload?.bytes ?? []);
    const res = await uploader.uploadBytes(
      event.sender.id,
      bytes,
      payload?.name,
      payload?.mode ?? store.getConfig().channelMode,
    );
    return finalizeUpload(res, payload?.name);
  },
);

ipcMain.handle(
  'qimg-bed:upload-file',
  async (
    event,
    payload: { filePath: string; mode?: ChannelMode },
  ): Promise<UploadResult> => {
    try {
      const filePath = payload?.filePath?.trim();
      if (!filePath) return { ok: false, error: '无效的图片路径' };

      const buf = await readFile(filePath);
      if (buf.byteLength === 0) return { ok: false, error: '图片文件为空' };
      if (buf.byteLength > MAX_IMAGE_BYTES) {
        return { ok: false, error: `图片超过 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB 限制` };
      }

      const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      const name = basename(filePath);
      const fmt = detectImageFormat(bytes);

      // Hand non-PNG/JPG/GIF buffers back to renderer for hardware OffscreenCanvas PNG transcode
      if (!isDirectUploadFormat(fmt)) {
        return { ok: false, error: '需要转码为 PNG', needsTranscode: true, bytes, name };
      }

      const res = await uploader.uploadBytes(
        event.sender.id,
        bytes,
        name,
        payload?.mode ?? store.getConfig().channelMode,
      );
      return finalizeUpload(res, name);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
);

ipcMain.handle(
  'qimg-bed:upload-clipboard',
  async (event, payload?: { mode?: ChannelMode }): Promise<UploadResult> => {
    const image = clipboard.readImage();
    if (image.isEmpty()) return { ok: false, error: '剪贴板中暂无图片' };
    const buf = image.toPNG();
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const res = await uploader.uploadBytes(
      event.sender.id,
      bytes,
      'clipboard.png',
      payload?.mode ?? store.getConfig().channelMode,
    );
    return finalizeUpload(res, 'clipboard.png');
  },
);
