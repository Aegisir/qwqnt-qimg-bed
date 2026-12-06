import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore, mergeConfig, type StorageBackend } from '../src/main/store.ts';
import {
  DEFAULT_CONFIG,
  HISTORY_STORAGE_ID,
  MAX_HISTORY,
  PLUGIN_ID,
} from '../src/shared/types.ts';

function createMemoryBackend(initial: Record<string, unknown> = {}): {
  backend: StorageBackend;
  data: Map<string, unknown>;
} {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    data,
    backend: {
      read<T>(id: string, fallback: T): T {
        return (data.has(id) ? data.get(id) : fallback) as T;
      },
      write<T>(id: string, value: T): boolean {
        data.set(id, structuredClone(value));
        return true;
      },
    },
  };
}

test('mergeConfig migrates legacy showToolbarBtn=false and guards invalid enums', () => {
  const migrated = mergeConfig(DEFAULT_CONFIG, { showToolbarBtn: false } as never);
  assert.equal(migrated.iconPosition, 'hidden');

  const guarded = mergeConfig(DEFAULT_CONFIG, {
    channelMode: 'invalid' as never,
    outputFormat: 'xml' as never,
    iconPosition: 'sidebar' as never,
    autoCopy: 'yes' as never,
  });
  assert.deepEqual(guarded, DEFAULT_CONFIG);
});

test('createStore persists config patches and sanitizes corrupted history records', () => {
  const { backend, data } = createMemoryBackend({
    [PLUGIN_ID]: { iconPosition: 'top', outputFormat: 'markdown' },
    [HISTORY_STORAGE_ID]: {
      items: [
        null,
        { url: '', channel: 'homework' },
        { url: 'https://p.qlogo.cn/1', channel: 'unknown' },
        { url: 'https://p.qlogo.cn/valid', channel: 'homework', name: 'ok.png', createdAt: 100 },
      ],
    },
  });

  const store = createStore(backend, () => 200);
  assert.equal(store.getConfig().iconPosition, 'top');
  assert.equal(store.getConfig().outputFormat, 'markdown');
  assert.equal(store.getHistory().length, 1);
  assert.equal(store.getHistory()[0]?.url, 'https://p.qlogo.cn/valid');

  const updated = store.updateConfig({ channelMode: 'connect', autoCopy: false });
  assert.equal(updated.channelMode, 'connect');
  assert.equal(updated.autoCopy, false);
  assert.deepEqual(data.get(PLUGIN_ID), updated);
});

test('createStore deduplicates URLs, caps at MAX_HISTORY, ignores failures, and clears cleanly', () => {
  let clock = 1000;
  const { backend } = createMemoryBackend();
  const store = createStore(backend, () => ++clock);

  assert.equal(store.recordUpload({ ok: false, error: 'boom' }, 'bad.png'), false);
  assert.equal(store.getHistory().length, 0);

  for (let i = 0; i < MAX_HISTORY + 5; i++) {
    assert.equal(
      store.recordUpload(
        { ok: true, url: `https://p.qlogo.cn/${i}`, channel: 'homework', mime: 'image/png', size: 10 },
        `img_${i}.png`,
      ),
      true,
    );
  }
  assert.equal(store.getHistory().length, MAX_HISTORY);
  assert.equal(store.getHistory()[0]?.url, `https://p.qlogo.cn/${MAX_HISTORY + 4}`);

  // Re-uploading an existing URL bubbles it to the top without duplicating
  store.recordUpload(
    { ok: true, url: 'https://p.qlogo.cn/10', channel: 'connect', mime: 'image/png', size: 10 },
    'dup.png',
  );
  assert.equal(store.getHistory().length, MAX_HISTORY);
  assert.equal(store.getHistory()[0]?.url, 'https://p.qlogo.cn/10');
  assert.equal(store.getHistory()[0]?.channel, 'connect');

  assert.equal(store.clearHistory(), true);
  assert.equal(store.getHistory().length, 0);
  assert.equal(store.clearHistory(), false);
});
