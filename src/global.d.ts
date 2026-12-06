import type { QimgBedAPI } from './shared/types';

declare global {
  interface QwQNTPluginMeta {
    namespace: string;
    path: string;
    packageJson: Record<string, unknown>;
  }

  interface QwQNTPlugin {
    meta: QwQNTPluginMeta;
  }

  const __self: QwQNTPlugin;

  interface IpcInterceptResult {
    action: 'replace' | 'block' | 'pass';
    args?: unknown[];
  }

  interface IpcInterceptorAPI {
    interceptIpcSend(
      callback: (...args: any[]) => IpcInterceptResult | unknown[] | void,
    ): () => void;
    onIpcSendEvents(
      eventName: string | string[],
      callback: (...args: any[]) => void,
    ): () => void;
  }

  const IpcInterceptor: IpcInterceptorAPI;

  namespace RendererEvents {
    const onLogin: (callback: (uid?: string) => void) => void;
    const onSettingsWindowCreated: (callback: () => void) => void;
    const onSettingsWindowCreatedOnce: (callback: () => void) => void;
    const onMessageWindowCreated: (callback: () => void) => void;
    const onMessageWindowCreatedOnce: (callback: () => void) => void;
  }

  namespace PluginSettings {
    interface ICommon {
      readConfig: <T>(id: string, defaultConfig?: T) => T;
      writeConfig: <T>(id: string, newConfig: T) => boolean;
      openPath: (path: string) => void;
      openExternal: (url: string) => void;
    }

    interface IRenderer extends ICommon {
      registerPluginSettings: (packageJson: Record<string, unknown>) => Promise<HTMLDivElement>;
    }

    const main: ICommon;
    const preload: ICommon;
    const renderer: IRenderer;
  }

  interface Window {
    qimgBed: QimgBedAPI;
  }
}

export {};
