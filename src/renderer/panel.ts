import { PLUGIN_DISPLAY_NAME, type QimgConfig } from '../shared/types.ts';
import {
  clamp,
  hideNativeTooltip,
  injectStyle,
  renderImageUploadIcon,
  runQuickUpload,
  uploadBlob,
  uploadClipboardImage,
  uploadDropped,
} from './image.ts';

const STYLE_ID = 'qimg-bed-panel-style';
const VIEWPORT_PAD = 12;

const ICON_FILE =
  '<svg class="q-svg-icon q-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.4"/><path d="m3.5 16.5 4.4-4.2a1.6 1.6 0 0 1 2.2 0l3.8 3.6"/><path d="m14 14.5 1.8-1.7a1.5 1.5 0 0 1 2.1 0L20.5 15"/></svg>';
const ICON_CLIPBOARD =
  '<svg class="q-svg-icon q-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px"><rect x="8" y="2.5" width="8" height="3.5" rx="1"/><path d="M16 4h2.5a2 2 0 0 1 2 2v13.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2H8"/></svg>';

const PANEL_CSS = `
@keyframes qimg-fade-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
.qimg-menu {
  z-index: 9999;
  animation: qimg-fade-in 0.1s cubic-bezier(0.2, 0, 0, 1);
}
.qimg-menu.drag {
  border-color: var(--brand_standard, #0099ff);
}
.qimg-menu .q-context-menu-item {
  cursor: pointer;
}
.qimg-menu-text {
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; white-space: nowrap;
}
.qimg-kbd {
  font-size: 12px; opacity: 0.4;
}
.qimg-pill {
  position: fixed; z-index: 9999;
  display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 12px; border-radius: 8px;
  font-size: 13px; line-height: 18px; font-weight: 400;
  background-color: var(--blur_middle_standard, var(--bg_top_light, #303030));
  backdrop-filter: blur(20px); background-clip: padding-box;
  color: var(--text_primary, #fff);
  border: var(--border_secondary, 1px solid rgba(255, 255, 255, 0.2));
  box-shadow: var(--shadow_bg_middle_secondary, 0 8px 16px rgba(0, 0, 0, 0.14));
  white-space: nowrap; user-select: none;
  animation: qimg-fade-in 0.12s cubic-bezier(0.2, 0, 0, 1);
  transition: background-color 0.14s ease, border-color 0.14s ease;
}
.qimg-pill-ico {
  width: 14px; height: 14px; flex-shrink: 0;
  color: var(--icon_primary, var(--text_secondary, #aaa));
  transition: color 0.14s ease;
}
.qimg-pill.over {
  border-color: var(--brand_standard, #0099ff);
  background-color: color-mix(in srgb, var(--brand_standard, #0099ff) 18%, var(--bg_top_light, #303030));
}
.qimg-pill.over .qimg-pill-ico {
  color: var(--brand_standard, #0099ff);
}
`;

let menuEl: HTMLDivElement | null = null;
let pillEl: HTMLDivElement | null = null;
let pillCleanup: (() => void) | null = null;
let closeMenu: (() => void) | null = null;
let fileInputEl: HTMLInputElement | null = null;
let currentConfig: QimgConfig;

function positionNearAnchor(el: HTMLElement, anchor: Element | null | undefined, gap = 6): void {
  const rect = anchor?.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = rect
    ? clamp(rect.left + rect.width / 2 - w / 2, VIEWPORT_PAD, window.innerWidth - w - VIEWPORT_PAD)
    : clamp((window.innerWidth - w) / 2, VIEWPORT_PAD, window.innerWidth - w - VIEWPORT_PAD);
  // Prefer above anchor; flip below when anchored near the top bar
  const preferredTop = rect
    ? rect.top - h - gap >= VIEWPORT_PAD
      ? rect.top - h - gap
      : rect.bottom + gap
    : (window.innerHeight - h) / 2;
  const top = clamp(preferredTop, VIEWPORT_PAD, window.innerHeight - h - VIEWPORT_PAD);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function openFilePicker(): void {
  if (!fileInputEl) {
    fileInputEl = document.createElement('input');
    fileInputEl.type = 'file';
    fileInputEl.accept = 'image/*';
    fileInputEl.addEventListener('change', () => {
      const file = fileInputEl?.files?.[0];
      if (fileInputEl) fileInputEl.value = '';
      if (!file) return;
      void runQuickUpload(
        async () => ({
          result: await uploadBlob(file, file.name, currentConfig.channelMode),
          name: file.name,
        }),
        currentConfig,
      );
    });
  }
  fileInputEl.value = '';
  fileInputEl.click();
}

export function setPanelConfig(config: QimgConfig): void {
  currentConfig = config;
}

export function isUploadPanelOpen(): boolean {
  return menuEl !== null;
}

export function closeUploadPanel(): void {
  closeMenu?.();
}

export function showDragPill(
  anchor: Element,
  onDrop: (dt: DataTransfer | null) => void,
  onHide?: () => void,
): void {
  if (menuEl || pillEl) return;
  hideNativeTooltip();
  injectStyle(STYLE_ID, PANEL_CSS);

  const pill = document.createElement('div');
  pill.className = 'qimg-pill';
  pill.innerHTML = `${renderImageUploadIcon(14, 'qimg-pill-ico')}<span>拖到此处上传到 ${PLUGIN_DISPLAY_NAME}</span>`;
  const labelEl = pill.querySelector('span')!;
  pill.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!pill.classList.contains('over')) {
      pill.classList.add('over');
      labelEl.textContent = `松开上传到 ${PLUGIN_DISPLAY_NAME}`;
    }
  });
  pill.addEventListener('dragleave', (e) => {
    if (!pill.contains(e.relatedTarget as Node | null)) {
      pill.classList.remove('over');
      labelEl.textContent = `拖到此处上传到 ${PLUGIN_DISPLAY_NAME}`;
    }
  });
  pill.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dt = e.dataTransfer;
    onDrop(dt);
    hideDragPill();
  });

  // QQNT delegates image drags to Electron native startDrag, which often skips DOM dragend
  const ac = new AbortController();
  const { signal } = ac;
  let leaveTimer: number | undefined;
  const cancelLeave = () => window.clearTimeout(leaveTimer);

  window.addEventListener('dragend', hideDragPill, { capture: true, signal });
  window.addEventListener('drop', hideDragPill, { signal });
  window.addEventListener('pointerup', hideDragPill, { capture: true, signal });
  window.addEventListener('pointerdown', hideDragPill, { capture: true, signal });
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.buttons === 0) hideDragPill();
    },
    { capture: true, signal },
  );
  window.addEventListener('blur', hideDragPill, { signal });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') hideDragPill();
    },
    { signal },
  );
  window.addEventListener('dragenter', cancelLeave, { capture: true, signal });
  window.addEventListener('dragover', cancelLeave, { capture: true, signal });
  window.addEventListener(
    'dragleave',
    (e) => {
      if (!e.relatedTarget) {
        cancelLeave();
        leaveTimer = window.setTimeout(hideDragPill, 350);
      }
    },
    { capture: true, signal },
  );

  pillCleanup = () => {
    cancelLeave();
    ac.abort();
    onHide?.();
  };

  document.body.append(pill);
  positionNearAnchor(pill, anchor, 10);
  pillEl = pill;
}

export function hideDragPill(): void {
  const cleanup = pillCleanup;
  pillCleanup = null;
  cleanup?.();
  pillEl?.remove();
  pillEl = null;
}

export function toggleUploadPanel(
  config: QimgConfig,
  anchor?: Element | null,
  getDraggedImg?: () => HTMLImageElement | null,
): void {
  currentConfig = config;
  hideNativeTooltip();
  if (closeMenu) {
    closeMenu();
    return;
  }

  hideDragPill();
  injectStyle(STYLE_ID, PANEL_CSS);

  const menu = document.createElement('div');
  menu.className = 'q-context-menu qimg-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', PLUGIN_DISPLAY_NAME);
  menu.innerHTML = `
    <div class="q-context-menu-item q-context-menu-item--normal" role="menuitem" data-action="file">
      <div class="q-context-menu-item__icon q-context-menu-item__head">${ICON_FILE}</div>
      <span class="q-context-menu-item__text qimg-menu-text">选择本地图片</span>
    </div>
    <div class="q-context-menu-item q-context-menu-item--normal" role="menuitem" data-action="clipboard">
      <div class="q-context-menu-item__icon q-context-menu-item__head">${ICON_CLIPBOARD}</div>
      <span class="q-context-menu-item__text qimg-menu-text">
        <span>上传剪贴板图片</span>
        <span class="qimg-kbd">Ctrl+V</span>
      </span>
    </div>
  `;

  const ac = new AbortController();
  const { signal } = ac;

  const close = () => {
    ac.abort();
    anchor?.classList.remove('open');
    menu.remove();
    menuEl = null;
    closeMenu = null;
  };

  menu.addEventListener('click', (event) => {
    const item =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
    const action = item?.dataset.action;
    if (!action) return;
    close();
    if (action === 'file') {
      openFilePicker();
      return;
    }
    if (action === 'clipboard') {
      void runQuickUpload(
        async () => ({
          result: await uploadClipboardImage(currentConfig.channelMode),
          name: 'clipboard.png',
        }),
        currentConfig,
      );
    }
  });

  // Dismiss on outside click, Escape, or window blur; let anchor click toggle cleanly
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && (menu.contains(target) || anchor?.contains(target))) return;
      close();
    },
    { capture: true, signal },
  );

  document.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    },
    { signal },
  );

  window.addEventListener('blur', close, { signal });

  document.addEventListener(
    'paste',
    (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            close();
            const name = file.name || 'clipboard.png';
            void runQuickUpload(
              async () => ({
                result: await uploadBlob(file, name, currentConfig.channelMode),
                name,
              }),
              currentConfig,
            );
            return;
          }
        }
      }
    },
    { signal },
  );

  menu.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    menu.classList.add('drag');
  });
  menu.addEventListener('dragleave', (e) => {
    if (!menu.contains(e.relatedTarget as Node | null)) menu.classList.remove('drag');
  });
  menu.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const dt = e.dataTransfer;
    const draggedImg = getDraggedImg?.() ?? null;
    close();
    void runQuickUpload(() => uploadDropped(dt, draggedImg, currentConfig.channelMode), currentConfig);
  });

  anchor?.classList.add('open');
  document.body.append(menu);
  positionNearAnchor(menu, anchor, 6);
  menuEl = menu;
  closeMenu = close;
}
