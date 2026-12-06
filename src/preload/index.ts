import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  ChannelMode,
  HistoryItem,
  QimgBedAPI,
  QimgConfig,
  QimgConfigPatch,
} from '../shared/types';

const api: QimgBedAPI = {
  getConfig: () => ipcRenderer.invoke('qimg-bed:get-config'),
  setConfig: (patch: QimgConfigPatch) => ipcRenderer.send('qimg-bed:set-config', patch),
  onConfigChange: (listener: (config: QimgConfig) => void) => {
    const handler = (_event: IpcRendererEvent, config: QimgConfig) => listener(config);
    ipcRenderer.on('qimg-bed:config-changed', handler);
    return () => ipcRenderer.removeListener('qimg-bed:config-changed', handler);
  },
  getHistory: () => ipcRenderer.invoke('qimg-bed:get-history'),
  clearHistory: () => ipcRenderer.send('qimg-bed:clear-history'),
  onHistoryChange: (listener: (items: HistoryItem[]) => void) => {
    const handler = (_event: IpcRendererEvent, items: HistoryItem[]) => listener(items);
    ipcRenderer.on('qimg-bed:history-changed', handler);
    return () => ipcRenderer.removeListener('qimg-bed:history-changed', handler);
  },
  uploadBytes: (bytes: Uint8Array, name?: string, mode?: ChannelMode) =>
    ipcRenderer.invoke('qimg-bed:upload-bytes', { bytes, name, mode }),
  uploadFile: (filePath: string, mode?: ChannelMode) =>
    ipcRenderer.invoke('qimg-bed:upload-file', { filePath, mode }),
  uploadClipboard: (mode?: ChannelMode) =>
    ipcRenderer.invoke('qimg-bed:upload-clipboard', { mode }),
  copyText: (text: string) => ipcRenderer.send('qimg-bed:copy-text', text),
};

contextBridge.exposeInMainWorld('qimgBed', api);
