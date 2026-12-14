import {
  createThreadSurfaceBridge as createBridgeCore,
  getCreateThreadChannel,
  getCreateWorkspaceChannel,
  getOpenSettingsWindowChannel,
  getPatchGlobalSettingsChannel,
  getPatchRuntimeGlobalWorkspaceChannel,
  getPatchSettingsChannelsFeishuBindingChannel,
  getPatchSettingsChannelsFeishuChannel,
  getPatchSettingsIdentityChannel,
  getProbeSettingsProviderChannel,
  getPatchSettingsProvidersChannel,
  getPatchThreadRuntimeChannel,
  getPatchWorkspaceCapabilityChannel,
  getPatchWorkspaceSettingsChannel,
  getReadWorkspaceSettingsChannel,
  getThreadSurfaceReadChannel,
  getSendThreadInputChannel,
  getShowPathInFinderChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getThreadUpdateChannel,
  type IpcInvokeLike,
  type IpcSubscribeLike,
} from "./thread-surface-bridge.js";

export interface ContextBridgeLike {
  exposeInMainWorld(name: string, api: unknown): void;
}

type ThreadSurfaceIpcChannel =
  | ReturnType<typeof getThreadSurfaceReadChannel>
  | ReturnType<typeof getSendThreadInputChannel>
  | ReturnType<typeof getShowPathInFinderChannel>
  | ReturnType<typeof getOpenSettingsWindowChannel>
  | ReturnType<typeof getCreateWorkspaceChannel>
  | ReturnType<typeof getCreateThreadChannel>
  | ReturnType<typeof getSetWorkspaceMemoryEnabledChannel>
  | ReturnType<typeof getPatchGlobalSettingsChannel>
  | ReturnType<typeof getPatchRuntimeGlobalWorkspaceChannel>
  | ReturnType<typeof getPatchSettingsProvidersChannel>
  | ReturnType<typeof getProbeSettingsProviderChannel>
  | ReturnType<typeof getPatchSettingsChannelsFeishuChannel>
  | ReturnType<typeof getPatchSettingsIdentityChannel>
  | ReturnType<typeof getPatchSettingsChannelsFeishuBindingChannel>
  | ReturnType<typeof getReadWorkspaceSettingsChannel>
  | ReturnType<typeof getPatchWorkspaceSettingsChannel>
  | ReturnType<typeof getPatchWorkspaceCapabilityChannel>
  | ReturnType<typeof getPatchThreadRuntimeChannel>;

type ThreadSurfaceSubscribeChannel =
  ReturnType<typeof getThreadUpdateChannel>;

export interface IpcRendererLike extends IpcInvokeLike, IpcSubscribeLike {}

export interface ElectronPreloadModuleLike {
  contextBridge: ContextBridgeLike;
  ipcRenderer: IpcRendererLike;
}

export function createThreadSurfaceIpcWhitelist(
  ipcRenderer: IpcRendererLike,
): IpcInvokeLike & IpcSubscribeLike {
  const allowedInvoke = new Set<ThreadSurfaceIpcChannel>([
    getThreadSurfaceReadChannel(),
    getSendThreadInputChannel(),
    getShowPathInFinderChannel(),
    getOpenSettingsWindowChannel(),
    getCreateWorkspaceChannel(),
    getCreateThreadChannel(),
    getSetWorkspaceMemoryEnabledChannel(),
    getPatchGlobalSettingsChannel(),
    getPatchRuntimeGlobalWorkspaceChannel(),
    getPatchSettingsProvidersChannel(),
    getProbeSettingsProviderChannel(),
    getPatchSettingsChannelsFeishuChannel(),
    getPatchSettingsIdentityChannel(),
    getPatchSettingsChannelsFeishuBindingChannel(),
    getReadWorkspaceSettingsChannel(),
    getPatchWorkspaceSettingsChannel(),
    getPatchWorkspaceCapabilityChannel(),
    getPatchThreadRuntimeChannel(),
  ]);
  const allowedSubscribe = new Set<ThreadSurfaceSubscribeChannel>([
    getThreadUpdateChannel(),
  ]);

  return {
    async invoke(channel: string, request: unknown): Promise<unknown> {
      if (!allowedInvoke.has(channel as ThreadSurfaceIpcChannel)) {
        throw new Error(`Thread surface preload rejected invoke channel: ${channel}`);
      }
      return await ipcRenderer.invoke(channel, request);
    },
    on(channel: string, listener: (_event: unknown, payload: unknown) => void): void {
      if (!allowedSubscribe.has(channel as ThreadSurfaceSubscribeChannel)) {
        throw new Error(`Thread surface preload rejected subscribe channel: ${channel}`);
      }
      ipcRenderer.on(channel, listener);
    },
    off(channel: string, listener: (_event: unknown, payload: unknown) => void): void {
      if (!allowedSubscribe.has(channel as ThreadSurfaceSubscribeChannel)) {
        throw new Error(`Thread surface preload rejected unsubscribe channel: ${channel}`);
      }
      ipcRenderer.off(channel, listener);
    },
  };
}

export function installThreadSurfaceBridge(module: ElectronPreloadModuleLike): void {
  module.contextBridge.exposeInMainWorld(
    "msgcodeThreadSurface",
    createBridgeCore(createThreadSurfaceIpcWhitelist(module.ipcRenderer)),
  );
}

if (typeof process.versions.electron === "string") {
  const electronModule = await import("electron");
  installThreadSurfaceBridge({
    contextBridge: electronModule.contextBridge,
    ipcRenderer: electronModule.ipcRenderer,
  });
}
