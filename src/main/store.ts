import {
  DEFAULT_CONFIG,
  HISTORY_STORAGE_ID,
  MAX_HISTORY,
  PLUGIN_ID,
  type ChannelMode,
  type HistoryItem,
  type IconPosition,
  type OutputFormat,
  type QimgConfig,
  type QimgConfigPatch,
  type UploadResult,
} from '../shared/types.ts';

export interface StorageBackend {
  read<T>(id: string, fallback: T): T;
  write<T>(id: string, value: T): boolean;
}

const CHANNEL_MODES = new Set<ChannelMode>(['auto', 'homework', 'connect']);
const OUTPUT_FORMATS = new Set<OutputFormat>(['url', 'markdown', 'html']);
const ICON_POSITIONS = new Set<IconPosition>(['chat', 'top', 'hidden']);

export function mergeConfig(base: QimgConfig, patch?: QimgConfigPatch | null): QimgConfig {
  const next = patch ?? {};
  const legacyShow = (next as { showToolbarBtn?: unknown }).showToolbarBtn;
  const iconPosition: IconPosition =
    next.iconPosition && ICON_POSITIONS.has(next.iconPosition)
      ? next.iconPosition
      : legacyShow === false
        ? 'hidden'
        : base.iconPosition;
  return {
    channelMode:
      next.channelMode && CHANNEL_MODES.has(next.channelMode)
        ? next.channelMode
        : base.channelMode,
    outputFormat:
      next.outputFormat && OUTPUT_FORMATS.has(next.outputFormat)
        ? next.outputFormat
        : base.outputFormat,
    autoCopy: typeof next.autoCopy === 'boolean' ? next.autoCopy : base.autoCopy,
    iconPosition,
    showContextMenu:
      typeof next.showContextMenu === 'boolean' ? next.showContextMenu : base.showContextMenu,
  };
}

function sanitizeHistory(raw: unknown): HistoryItem[] {
  const items = (raw as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  const valid: HistoryItem[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<HistoryItem>;
    if (
      typeof item.url === 'string' &&
      item.url.length > 0 &&
      (item.channel === 'homework' || item.channel === 'connect')
    ) {
      valid.push({
        url: item.url,
        channel: item.channel,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'image',
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
      });
      if (valid.length >= MAX_HISTORY) break;
    }
  }
  return valid;
}

export function createStore(backend: StorageBackend, now: () => number = Date.now) {
  let config = mergeConfig(
    DEFAULT_CONFIG,
    backend.read<QimgConfigPatch>(PLUGIN_ID, DEFAULT_CONFIG),
  );
  backend.write(PLUGIN_ID, config);

  let history = sanitizeHistory(backend.read<{ items?: unknown }>(HISTORY_STORAGE_ID, { items: [] }));

  return {
    getConfig: () => config,
    updateConfig(patch?: QimgConfigPatch | null): QimgConfig {
      config = mergeConfig(config, patch);
      backend.write(PLUGIN_ID, config);
      return config;
    },
    getHistory: () => history,
    recordUpload(result: UploadResult, name?: string): boolean {
      if (!result.ok) return false;
      history = [
        {
          url: result.url,
          channel: result.channel,
          name: name?.trim() || 'image',
          createdAt: now(),
        },
        ...history.filter((item) => item.url !== result.url),
      ].slice(0, MAX_HISTORY);
      backend.write(HISTORY_STORAGE_ID, { items: history });
      return true;
    },
    clearHistory(): boolean {
      if (history.length === 0) return false;
      history = [];
      backend.write(HISTORY_STORAGE_ID, { items: history });
      return true;
    },
  };
}
