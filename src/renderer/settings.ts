import {
  MAX_HISTORY,
  PLUGIN_DISPLAY_NAME,
  formatOutputLink,
  type ChannelMode,
  type HistoryItem,
  type IconPosition,
  type OutputFormat,
  type QimgConfig,
} from '../shared/types.ts';
import {
  bindNativeTooltips,
  hideNativeTooltip,
  injectStyle,
  notifyUploadResult,
  showToast,
  uploadBlob,
} from './image.ts';

const SETTINGS_STYLE_ID = 'qimg-bed-settings-style';

const SETTINGS_CSS = `
.tab-view.qwqnt-qimg-bed {
  width: 100%; max-width: 100%; box-sizing: border-box; overflow-x: hidden;
}
.tab-view.qwqnt-qimg-bed setting-item {
  gap: 12px;
}
.tab-view.qwqnt-qimg-bed setting-item > div:first-child {
  min-width: 0; flex: 1 1 0; overflow-wrap: anywhere;
}
.tab-view.qwqnt-qimg-bed setting-button,
.tab-view.qwqnt-qimg-bed .q-switch {
  flex-shrink: 0;
}
.tab-view.qwqnt-qimg-bed .q-switch {
  cursor: pointer;
}
.qimg-seg {
  display: inline-flex; align-items: center; gap: 2px; padding: 2px;
  border-radius: 6px; flex-shrink: 0;
  background: var(--overlay_hover, rgba(128, 128, 128, 0.1));
  border: 1px solid var(--border_dark, rgba(128, 128, 128, 0.16));
}
.qimg-seg-btn {
  border: none; background: transparent; cursor: pointer;
  padding: 4px 10px; border-radius: 4px;
  font-size: 12px; line-height: 16px; white-space: nowrap;
  color: var(--text_secondary, #888);
  transition: background-color 0.14s ease, color 0.14s ease;
}
.qimg-seg-btn:hover {
  color: var(--text_primary, inherit);
}
.qimg-seg-btn.active {
  background: var(--bg_top_light, var(--fill_light_primary, #fff));
  color: var(--text_primary, inherit);
  box-shadow: var(--shadow_card_rest, 0 1px 3px rgba(0, 0, 0, 0.14));
}
.qimg-h-left {
  display: flex; align-items: center; gap: 10px;
  flex: 1 1 0; width: 0; min-width: 0; overflow: hidden;
}
.qimg-h-thumb {
  width: 32px; height: 32px; border-radius: 4px; object-fit: cover; flex-shrink: 0;
  background: var(--overlay_hover, rgba(128, 128, 128, 0.12));
  cursor: pointer; transition: opacity 0.14s ease;
}
.qimg-h-thumb:hover {
  opacity: 0.82;
}
.qimg-h-info {
  display: flex; flex-direction: column; gap: 2px;
  flex: 1 1 0; width: 0; min-width: 0; overflow: hidden;
}
.qimg-h-url {
  display: block; width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; line-height: 18px; color: var(--text_primary, inherit);
  cursor: pointer; transition: color 0.14s ease;
}
.qimg-h-url:hover {
  color: var(--brand_standard, #0099ff);
  text-decoration: underline;
}
.qimg-foot {
  text-align: center; font-size: 12px; line-height: 18px;
  color: var(--text_secondary, #888); opacity: 0.65;
  padding: 4px 0 24px; user-select: none;
}
`;

function formatTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return sameDay ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

export async function mountSettings(): Promise<void> {
  const pkg = __self.meta.packageJson as Record<string, unknown>;
  const view = await PluginSettings.renderer.registerPluginSettings(pkg);
  if (!view || view.dataset.qimgMounted) return;
  view.dataset.qimgMounted = '1';

  injectStyle(SETTINGS_STYLE_ID, SETTINGS_CSS);

  view.innerHTML = `
    <setting-section data-title="上传设置">
      <setting-panel>
        <setting-list data-direction="column">
          <setting-item data-direction="row">
            <div>
              <setting-text>上传通道</setting-text>
              <setting-text data-type="secondary">默认优先 A（群作业），失败降级 C（QQ 互联）</setting-text>
            </div>
            <div class="qimg-seg" data-seg="channelMode">
              <button class="qimg-seg-btn" type="button" data-value="auto">自动</button>
              <button class="qimg-seg-btn" type="button" data-value="homework">通道 A</button>
              <button class="qimg-seg-btn" type="button" data-value="connect">通道 C</button>
            </div>
          </setting-item>
          <setting-item data-direction="row">
            <div>
              <setting-text>复制格式</setting-text>
            </div>
            <div class="qimg-seg" data-seg="outputFormat">
              <button class="qimg-seg-btn" type="button" data-value="url">URL</button>
              <button class="qimg-seg-btn" type="button" data-value="markdown">Markdown</button>
              <button class="qimg-seg-btn" type="button" data-value="html">HTML</button>
            </div>
          </setting-item>
          <setting-item data-direction="row">
            <div>
              <setting-text>上传后自动复制</setting-text>
            </div>
            <div class="q-switch" role="switch" data-key="autoCopy"><span class="q-switch__handle"></span></div>
          </setting-item>
        </setting-list>
      </setting-panel>
    </setting-section>
    <setting-section data-title="入口与测试">
      <setting-panel>
        <setting-list data-direction="column">
          <setting-item data-direction="row">
            <div>
              <setting-text>入口图标位置</setting-text>
            </div>
            <div class="qimg-seg" data-seg="iconPosition">
              <button class="qimg-seg-btn" type="button" data-value="chat">聊天栏</button>
              <button class="qimg-seg-btn" type="button" data-value="top">顶部栏</button>
              <button class="qimg-seg-btn" type="button" data-value="hidden">隐藏</button>
            </div>
          </setting-item>
          <setting-item data-direction="row">
            <div>
              <setting-text>聊天图片右键上传</setting-text>
            </div>
            <div class="q-switch" role="switch" data-key="showContextMenu"><span class="q-switch__handle"></span></div>
          </setting-item>
          <setting-item data-direction="row">
            <div>
              <setting-text>上传测试</setting-text>
              <setting-text data-type="secondary" data-test-status>选择本地图片测试当前通道</setting-text>
            </div>
            <setting-button data-type="secondary" data-test-btn>选图上传</setting-button>
            <input type="file" accept="image/*" hidden data-test-input />
          </setting-item>
        </setting-list>
      </setting-panel>
    </setting-section>
    <setting-section data-title="上传历史">
      <setting-panel>
        <setting-list data-direction="column" data-hist-list>
          <setting-item data-direction="row">
            <setting-text data-type="secondary" data-hist-meta>暂无上传记录（0 / ${MAX_HISTORY}）</setting-text>
            <setting-button data-type="secondary" data-clear-btn hidden>清空</setting-button>
          </setting-item>
        </setting-list>
      </setting-panel>
    </setting-section>
    <div class="qimg-foot">${PLUGIN_DISPLAY_NAME} · v${String(pkg.version ?? '')}</div>
  `;

  let current = await window.qimgBed.getConfig();

  const apply = (config: QimgConfig) => {
    current = config;
    for (const sw of view.querySelectorAll<HTMLElement>('.q-switch[data-key]')) {
      const key = sw.dataset.key as keyof QimgConfig;
      const active = config[key] === true;
      sw.classList.toggle('is-active', active);
      sw.setAttribute('aria-checked', String(active));
    }
    for (const seg of view.querySelectorAll<HTMLElement>('[data-seg]')) {
      const key = seg.dataset.seg as 'channelMode' | 'outputFormat' | 'iconPosition';
      const activeValue = config[key];
      for (const btn of seg.querySelectorAll<HTMLButtonElement>('.qimg-seg-btn')) {
        btn.classList.toggle('active', btn.dataset.value === activeValue);
      }
    }
  };

  view.addEventListener('click', ({ target }) => {
    if (!(target instanceof Element)) return;

    const sw = target.closest<HTMLElement>('.q-switch[data-key]');
    if (sw) {
      const key = sw.dataset.key as 'autoCopy' | 'showContextMenu';
      const next = sw.classList.toggle('is-active');
      sw.setAttribute('aria-checked', String(next));
      window.qimgBed.setConfig({ [key]: next });
      return;
    }

    const segBtn = target.closest<HTMLButtonElement>('.qimg-seg-btn[data-value]');
    const seg = segBtn?.closest<HTMLElement>('[data-seg]');
    if (segBtn && seg) {
      const key = seg.dataset.seg as 'channelMode' | 'outputFormat' | 'iconPosition';
      const value = segBtn.dataset.value!;
      if (key === 'channelMode') {
        window.qimgBed.setConfig({ channelMode: value as ChannelMode });
      } else if (key === 'outputFormat') {
        window.qimgBed.setConfig({ outputFormat: value as OutputFormat });
      } else if (key === 'iconPosition') {
        window.qimgBed.setConfig({ iconPosition: value as IconPosition });
      }
    }
  });

  const testBtn = view.querySelector<HTMLElement>('[data-test-btn]')!;
  const testInput = view.querySelector<HTMLInputElement>('[data-test-input]')!;
  const testStatus = view.querySelector<HTMLElement>('[data-test-status]')!;
  const histList = view.querySelector<HTMLElement>('[data-hist-list]')!;
  const histMeta = view.querySelector<HTMLElement>('[data-hist-meta]')!;
  const clearBtn = view.querySelector<HTMLElement>('[data-clear-btn]')!;

  const renderHistory = (items: HistoryItem[]) => {
    hideNativeTooltip();
    for (const old of histList.querySelectorAll('[data-hist-row]')) old.remove();
    const empty = items.length === 0;
    histMeta.textContent = empty
      ? `暂无上传记录（0 / ${MAX_HISTORY}）`
      : `已保存 ${items.length} / ${MAX_HISTORY} 条记录`;
    clearBtn.hidden = empty;

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const row = document.createElement('setting-item');
      row.setAttribute('data-direction', 'row');
      row.setAttribute('data-hist-row', '1');

      const left = document.createElement('div');
      left.className = 'qimg-h-left';

      const thumb = document.createElement('img');
      thumb.className = 'qimg-h-thumb';
      thumb.src = item.url;
      thumb.dataset.openUrl = item.url;
      thumb.dataset.qimgTip = '在浏览器中查看原图';

      const info = document.createElement('div');
      info.className = 'qimg-h-info';

      const urlSpan = document.createElement('span');
      urlSpan.className = 'qimg-h-url';
      urlSpan.textContent = item.url;
      urlSpan.dataset.openUrl = item.url;
      urlSpan.dataset.qimgTip = `${item.url}\n点击在浏览器中打开`;
      urlSpan.dataset.qimgTipMax = '360px';

      const sub = document.createElement('setting-text');
      sub.setAttribute('data-type', 'secondary');
      const channelText = item.channel === 'homework' ? '通道 A' : '通道 C';
      const timeText = formatTime(item.createdAt);
      sub.textContent = timeText ? `${channelText} · ${timeText}` : channelText;

      info.append(urlSpan, sub);
      left.append(thumb, info);

      const copyBtn = document.createElement('setting-button');
      copyBtn.setAttribute('data-type', 'secondary');
      copyBtn.textContent = '复制';
      copyBtn.addEventListener('click', () => {
        const formatted = formatOutputLink(item.url, current.outputFormat, item.name);
        window.qimgBed.copyText(formatted);
        showToast('已复制到剪贴板');
      });

      row.append(left, copyBtn);
      frag.append(row);
    }
    histList.append(frag);
  };

  bindNativeTooltips(histList);

  histList.addEventListener('click', ({ target }) => {
    if (!(target instanceof Element)) return;
    const opener = target.closest<HTMLElement>('[data-open-url]');
    const url = opener?.dataset.openUrl;
    if (url && /^https?:\/\//i.test(url)) {
      PluginSettings.renderer.openExternal(url);
    }
  });

  clearBtn.addEventListener('click', () => {
    window.qimgBed.clearHistory();
    showToast('已清空上传历史');
  });

  testBtn.addEventListener('click', () => testInput.click());
  testInput.addEventListener('change', async () => {
    const file = testInput.files?.[0];
    if (!file) return;
    testStatus.textContent = '上传中…';
    try {
      const res = await uploadBlob(file, file.name, current.channelMode);
      testStatus.textContent = res.ok
        ? `[${res.channel === 'homework' ? '通道A' : '通道C'}] ${res.url}`
        : `失败：${res.error}`;
      notifyUploadResult(res, current, file.name);
    } finally {
      testInput.value = '';
    }
  });

  apply(current);
  renderHistory(await window.qimgBed.getHistory());
  window.qimgBed.onConfigChange(apply);
  window.qimgBed.onHistoryChange(renderHistory);
}
