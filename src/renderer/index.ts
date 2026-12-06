import {
  PLUGIN_DISPLAY_NAME,
  type IconPosition,
  type QimgConfig,
} from '../shared/types.ts';
import {
  bindNativeTooltips,
  findChatImage,
  hideNativeTooltip,
  renderImageUploadIcon,
  runQuickUpload,
  uploadDropped,
  uploadImageElement,
} from './image.ts';
import {
  closeUploadPanel,
  hideDragPill,
  isUploadPanelOpen,
  setPanelConfig,
  showDragPill,
  toggleUploadPanel,
} from './panel.ts';
import { mountSettings } from './settings.ts';

const TOOLBAR_BTN_ID = 'qimg-bed-toolbar-btn';
const MENU_ITEM_ATTR = 'data-qimg-bed-item';
const CONTEXT_WINDOW_MS = 1500;

let config: QimgConfig;
let chatHooked = false;
let actionBtn: HTMLDivElement | null = null;
let mountedPos: IconPosition | null = null;
let pendingSync = false;
let lastContextImg: HTMLImageElement | null = null;
let lastContextAt = 0;
let activeDraggedImg: HTMLImageElement | null = null;

function handleQuickDrop(dt: DataTransfer | null): void {
  const dragged = activeDraggedImg;
  activeDraggedImg = null;
  void runQuickUpload(() => uploadDropped(dt, dragged, config.channelMode), config);
}

function createActionButton(): HTMLDivElement {
  const wrapper = document.createElement('div');
  wrapper.id = TOOLBAR_BTN_ID;
  wrapper.className = 'bar-icon normal enable';
  wrapper.innerHTML = `<div class="icon-item" bf-toolbar-item="" role="button" aria-label="${PLUGIN_DISPLAY_NAME}" data-qimg-tip="${PLUGIN_DISPLAY_NAME}" tabindex="0">${renderImageUploadIcon(20)}</div>`;
  bindNativeTooltips(wrapper);
  wrapper.addEventListener('click', () =>
    toggleUploadPanel(config, wrapper, () => activeDraggedImg),
  );
  wrapper.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  wrapper.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    handleQuickDrop(e.dataTransfer);
    hideDragPill();
  });
  return wrapper;
}

function syncActionButton(): void {
  if (!config || config.iconPosition === 'hidden') {
    hideNativeTooltip();
    closeUploadPanel();
    actionBtn?.remove();
    actionBtn = null;
    mountedPos = null;
    hideDragPill();
    return;
  }

  if (actionBtn?.isConnected && mountedPos === config.iconPosition) return;

  const targetBar =
    config.iconPosition === 'top'
      ? document.querySelector('.panel-header__action .func-bar-top')
      : document.getElementById('func-bar-shortcuts-left');
  if (!targetBar) return;

  const btn = actionBtn ?? createActionButton();
  actionBtn = btn;
  mountedPos = config.iconPosition;
  const iconItem = btn.querySelector<HTMLElement>('.icon-item');
  if (iconItem) {
    iconItem.dataset.qimgTipPos = config.iconPosition === 'top' ? 'bottom' : 'top';
  }

  if (btn.parentElement === targetBar) return;
  if (config.iconPosition === 'top') {
    const moreBtn = targetBar.querySelector('#id-func-bar-more');
    if (moreBtn) {
      targetBar.insertBefore(btn, moreBtn);
      return;
    }
  }
  targetBar.append(btn);
}

function scheduleSync(): void {
  if (config?.iconPosition === 'hidden') return;
  if (actionBtn?.isConnected && mountedPos === config?.iconPosition) return;
  if (pendingSync) return;
  pendingSync = true;
  queueMicrotask(() => {
    pendingSync = false;
    syncActionButton();
  });
}

function injectContextMenuItem(menu: Element): void {
  if (!config?.showContextMenu || !lastContextImg || Date.now() - lastContextAt > CONTEXT_WINDOW_MS) {
    return;
  }
  if (menu.querySelector(`[${MENU_ITEM_ATTR}]`)) return;

  const targetImg = lastContextImg;
  const item = document.createElement('div');
  item.className = 'q-context-menu-item q-context-menu-item--normal';
  item.setAttribute(MENU_ITEM_ATTR, '1');
  item.innerHTML = `
    <div class="q-context-menu-item__icon q-context-menu-item__head">${renderImageUploadIcon(16)}</div>
    <span class="q-context-menu-item__text">上传到 ${PLUGIN_DISPLAY_NAME}</span>
  `;
  item.addEventListener('click', () => {
    menu.remove();
    void runQuickUpload(
      async () => ({
        result: await uploadImageElement(targetImg, config.channelMode),
        name: 'chat.png',
      }),
      config,
    );
  });

  menu.append(item);
}

async function initChatIntegration(): Promise<void> {
  if (chatHooked) return;
  chatHooked = true;

  config = await window.qimgBed.getConfig();
  setPanelConfig(config);
  window.qimgBed.onConfigChange((next) => {
    config = next;
    setPanelConfig(next);
    syncActionButton();
  });

  document.addEventListener(
    'contextmenu',
    (event) => {
      const img = findChatImage(event.target);
      lastContextImg = img;
      lastContextAt = img ? Date.now() : 0;
    },
    true,
  );

  document.addEventListener(
    'dragstart',
    (event) => {
      const img = findChatImage(event.target);
      activeDraggedImg = img;
      if (!img || isUploadPanelOpen() || config.iconPosition === 'hidden') return;
      if (actionBtn?.isConnected) {
        showDragPill(actionBtn, handleQuickDrop, () => {
          activeDraggedImg = null;
        });
      }
    },
    true,
  );

  document.addEventListener(
    'dragend',
    () => {
      activeDraggedImg = null;
    },
    true,
  );

  const observer = new MutationObserver((mutations) => {
    scheduleSync();
    if (!config.showContextMenu || !lastContextImg) return;
    if (Date.now() - lastContextAt > CONTEXT_WINDOW_MS) {
      lastContextImg = null;
      return;
    }
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        const menu = node.matches('.q-context-menu')
          ? node
          : node.querySelector('.q-context-menu');
        if (menu) {
          injectContextMenuItem(menu);
          return;
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  syncActionButton();
}

RendererEvents.onSettingsWindowCreated(() => {
  void mountSettings();
});

RendererEvents.onMessageWindowCreated(() => {
  void initChatIntegration();
});

// Handle standalone chat windows (#/chat) or late renderer injection
if (location.hash.startsWith('#/main/message') || location.hash.startsWith('#/chat')) {
  void initChatIntegration();
}
