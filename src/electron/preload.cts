////// Runtime preload bootstrap
// BrowserWindow 实际加载的是 preload.cjs，这里必须同步挂桥，不能再 fire-and-forget。

export interface ContextBridgeLike {
  exposeInMainWorld(name: string, api: unknown): void;
}

export interface IpcInvokeLike {
  invoke(channel: string, request: unknown): Promise<unknown>;
}

export interface IpcSubscribeLike {
  on(
    channel: string,
    listener: (_event: unknown, payload: unknown) => void,
  ): void;
  off(
    channel: string,
    listener: (_event: unknown, payload: unknown) => void,
  ): void;
}

export interface IpcRendererLike extends IpcInvokeLike, IpcSubscribeLike {}

export interface ElectronPreloadModuleLike {
  contextBridge: ContextBridgeLike;
  ipcRenderer: IpcRendererLike;
}

const THREAD_SURFACE_READ_CHANNEL = "msgcode:thread-surface-run-command" as const;
const THREAD_SEND_INPUT_CHANNEL = "msgcode:thread-send-input" as const;
const THREAD_SHOW_IN_FINDER_CHANNEL = "msgcode:thread-show-in-finder" as const;
const THREAD_OPEN_SETTINGS_WINDOW_CHANNEL = "msgcode:thread-open-settings-window" as const;
const THREAD_CREATE_WORKSPACE_CHANNEL = "msgcode:thread-create-workspace" as const;
const THREAD_CREATE_THREAD_CHANNEL = "msgcode:thread-create-thread" as const;
const THREAD_SET_WORKSPACE_MEMORY_ENABLED_CHANNEL = "msgcode:thread-set-workspace-memory-enabled" as const;
const THREAD_PATCH_GLOBAL_SETTINGS_CHANNEL = "msgcode:thread-patch-global-settings" as const;
const THREAD_PATCH_RUNTIME_GLOBAL_WORKSPACE_CHANNEL = "msgcode:thread-patch-runtime-global-workspace" as const;
const THREAD_PATCH_SETTINGS_PROVIDERS_CHANNEL = "msgcode:thread-patch-settings-providers" as const;
const THREAD_PROBE_SETTINGS_PROVIDER_CHANNEL = "msgcode:thread-probe-settings-provider" as const;
const THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_CHANNEL = "msgcode:thread-patch-settings-channels-feishu" as const;
const THREAD_PATCH_SETTINGS_IDENTITY_CHANNEL = "msgcode:thread-patch-settings-identity" as const;
const THREAD_PATCH_SETTINGS_CAPABILITY_PREFERENCES_CHANNEL = "msgcode:thread-patch-settings-capability-preferences" as const;
const THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_BINDING_CHANNEL = "msgcode:thread-patch-settings-channels-feishu-binding" as const;
const THREAD_READ_WORKSPACE_SETTINGS_CHANNEL = "msgcode:thread-read-workspace-settings" as const;
const THREAD_PATCH_WORKSPACE_SETTINGS_CHANNEL = "msgcode:thread-patch-workspace-settings" as const;
const THREAD_PATCH_WORKSPACE_CAPABILITY_CHANNEL = "msgcode:thread-patch-workspace-capability" as const;
const THREAD_PATCH_THREAD_RUNTIME_CHANNEL = "msgcode:thread-patch-runtime" as const;
const THREAD_UPDATED_CHANNEL = "msgcode:thread-updated" as const;

type ThreadSurfaceRunCommandRequest =
  | { command: "settings" | "settings-identity" | "settings-channels" | "workspace-tree" }
  | { command: "thread"; workspace: string; threadId: string }
  | { command: "shared" | "profile" | "capabilities" | "hall" | "neighbor"; workspace: string };

type SendThreadInputRequest = {
  workspacePath: string;
  threadId: string;
  text: string;
};

type ShowPathInFinderRequest = {
  path: string;
};

type OpenSettingsWindowRequest = {
  route?:
    | "/settings"
    | "/settings/capabilities"
    | "/settings/my-identity"
    | "/settings/workspace"
    | "/settings/channels/feishu"
    | "/settings/channels/telegram"
    | "/settings/channels/discord";
};

type CreateWorkspaceRequest = {
  name?: string;
};

type CreateThreadRequest = {
  workspacePath: string;
  title?: string;
};

type SetWorkspaceMemoryEnabledRequest = {
  workspacePath: string;
  enabled: boolean;
};

type PatchGlobalSettingsRequest = Record<string, unknown>;
type PatchRuntimeGlobalWorkspaceRequest = {
  workspaceRoot: string;
};
type PatchSettingsProvidersRequest = Record<string, unknown>;
type ProbeSettingsProviderRequest = Record<string, unknown>;
type PatchSettingsChannelsFeishuRequest = Record<string, unknown>;
type PatchSettingsIdentityRequest = Record<string, unknown>;
type PatchSettingsCapabilityPreferencesRequest = Record<string, unknown>;
type PatchSettingsChannelsFeishuBindingRequest = Record<string, unknown>;
type ReadWorkspaceSettingsRequest = {
  workspacePath?: string;
};
type PatchWorkspaceSettingsRequest = Record<string, unknown>;
type PatchWorkspaceCapabilityRequest = Record<string, unknown>;
type PatchThreadRuntimeRequest = Record<string, unknown>;
type ThreadUpdateEvent = {
  workspacePath: string;
  threadId: string;
};

export interface ThreadSurfaceBridge {
  mode: "live";
  runCommand(request: ThreadSurfaceRunCommandRequest): Promise<unknown>;
  sendThreadInput(request: SendThreadInputRequest): Promise<void>;
  showPathInFinder(request: ShowPathInFinderRequest): Promise<void>;
  openSettingsWindow(request?: OpenSettingsWindowRequest): Promise<void>;
  createWorkspace(request?: CreateWorkspaceRequest): Promise<unknown>;
  createThread(request: CreateThreadRequest): Promise<unknown>;
  setWorkspaceMemoryEnabled(request: SetWorkspaceMemoryEnabledRequest): Promise<void>;
  patchGlobalSettings(request: PatchGlobalSettingsRequest): Promise<unknown>;
  patchRuntimeGlobalWorkspace(request: PatchRuntimeGlobalWorkspaceRequest): Promise<unknown>;
  patchSettingsProviders(request: PatchSettingsProvidersRequest): Promise<unknown>;
  probeSettingsProvider(request: ProbeSettingsProviderRequest): Promise<unknown>;
  patchSettingsChannelsFeishu(request: PatchSettingsChannelsFeishuRequest): Promise<unknown>;
  patchSettingsIdentity(request: PatchSettingsIdentityRequest): Promise<unknown>;
  patchSettingsCapabilityPreferences(request: PatchSettingsCapabilityPreferencesRequest): Promise<unknown>;
  patchSettingsChannelsFeishuBinding(request: PatchSettingsChannelsFeishuBindingRequest): Promise<unknown>;
  readWorkspaceSettings(request?: ReadWorkspaceSettingsRequest): Promise<unknown>;
  patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown>;
  patchWorkspaceCapability(request: PatchWorkspaceCapabilityRequest): Promise<unknown>;
  patchThreadRuntime(request: PatchThreadRuntimeRequest): Promise<unknown>;
  onThreadUpdate(listener: (event: ThreadUpdateEvent) => void): () => void;
}

export function buildBootstrapPreloadModuleUrl(dirname: string): string {
  const normalizedDir = dirname.replace(/\\/g, "/").replace(/\/?$/, "/");
  if (/^[A-Za-z]:\//.test(normalizedDir)) {
    return encodeURI(`file:///${normalizedDir}preload.js`);
  }
  return encodeURI(`file://${normalizedDir}preload.js`);
}

export function createThreadSurfaceIpcWhitelist(
  ipcRenderer: IpcRendererLike,
): IpcInvokeLike & IpcSubscribeLike {
  const allowedInvoke = new Set<string>([
    THREAD_SURFACE_READ_CHANNEL,
    THREAD_SEND_INPUT_CHANNEL,
    THREAD_SHOW_IN_FINDER_CHANNEL,
    THREAD_OPEN_SETTINGS_WINDOW_CHANNEL,
    THREAD_CREATE_WORKSPACE_CHANNEL,
    THREAD_CREATE_THREAD_CHANNEL,
    THREAD_SET_WORKSPACE_MEMORY_ENABLED_CHANNEL,
    THREAD_PATCH_GLOBAL_SETTINGS_CHANNEL,
    THREAD_PATCH_RUNTIME_GLOBAL_WORKSPACE_CHANNEL,
    THREAD_PATCH_SETTINGS_PROVIDERS_CHANNEL,
    THREAD_PROBE_SETTINGS_PROVIDER_CHANNEL,
    THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_CHANNEL,
    THREAD_PATCH_SETTINGS_IDENTITY_CHANNEL,
    THREAD_PATCH_SETTINGS_CAPABILITY_PREFERENCES_CHANNEL,
    THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_BINDING_CHANNEL,
    THREAD_READ_WORKSPACE_SETTINGS_CHANNEL,
    THREAD_PATCH_WORKSPACE_SETTINGS_CHANNEL,
    THREAD_PATCH_WORKSPACE_CAPABILITY_CHANNEL,
    THREAD_PATCH_THREAD_RUNTIME_CHANNEL,
  ]);
  const allowedSubscribe = new Set<string>([
    THREAD_UPDATED_CHANNEL,
  ]);

  return {
    async invoke(channel: string, request: unknown): Promise<unknown> {
      if (!allowedInvoke.has(channel)) {
        throw new Error(`Thread surface preload rejected invoke channel: ${channel}`);
      }
      return await ipcRenderer.invoke(channel, request);
    },
    on(channel: string, listener: (_event: unknown, payload: unknown) => void): void {
      if (!allowedSubscribe.has(channel)) {
        throw new Error(`Thread surface preload rejected subscribe channel: ${channel}`);
      }
      ipcRenderer.on(channel, listener);
    },
    off(channel: string, listener: (_event: unknown, payload: unknown) => void): void {
      if (!allowedSubscribe.has(channel)) {
        throw new Error(`Thread surface preload rejected unsubscribe channel: ${channel}`);
      }
      ipcRenderer.off(channel, listener);
    },
  };
}

function createThreadSurfaceBridge(
  ipcInvoker: IpcInvokeLike & Partial<IpcSubscribeLike>,
): ThreadSurfaceBridge {
  return {
    mode: "live",
    async runCommand(request: ThreadSurfaceRunCommandRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_SURFACE_READ_CHANNEL, request);
    },
    async sendThreadInput(request: SendThreadInputRequest): Promise<void> {
      await ipcInvoker.invoke(THREAD_SEND_INPUT_CHANNEL, request);
    },
    async showPathInFinder(request: ShowPathInFinderRequest): Promise<void> {
      await ipcInvoker.invoke(THREAD_SHOW_IN_FINDER_CHANNEL, request);
    },
    async openSettingsWindow(request: OpenSettingsWindowRequest = {}): Promise<void> {
      await ipcInvoker.invoke(THREAD_OPEN_SETTINGS_WINDOW_CHANNEL, request);
    },
    async createWorkspace(request: CreateWorkspaceRequest = {}): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_CREATE_WORKSPACE_CHANNEL, request);
    },
    async createThread(request: CreateThreadRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_CREATE_THREAD_CHANNEL, request);
    },
    async setWorkspaceMemoryEnabled(request: SetWorkspaceMemoryEnabledRequest): Promise<void> {
      await ipcInvoker.invoke(THREAD_SET_WORKSPACE_MEMORY_ENABLED_CHANNEL, request);
    },
    async patchGlobalSettings(request: PatchGlobalSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_GLOBAL_SETTINGS_CHANNEL, request);
    },
    async patchRuntimeGlobalWorkspace(request: PatchRuntimeGlobalWorkspaceRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_RUNTIME_GLOBAL_WORKSPACE_CHANNEL, request);
    },
    async patchSettingsProviders(request: PatchSettingsProvidersRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_SETTINGS_PROVIDERS_CHANNEL, request);
    },
    async probeSettingsProvider(request: ProbeSettingsProviderRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PROBE_SETTINGS_PROVIDER_CHANNEL, request);
    },
    async patchSettingsChannelsFeishu(request: PatchSettingsChannelsFeishuRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_CHANNEL, request);
    },
    async patchSettingsIdentity(request: PatchSettingsIdentityRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_SETTINGS_IDENTITY_CHANNEL, request);
    },
    async patchSettingsCapabilityPreferences(request: PatchSettingsCapabilityPreferencesRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_SETTINGS_CAPABILITY_PREFERENCES_CHANNEL, request);
    },
    async patchSettingsChannelsFeishuBinding(request: PatchSettingsChannelsFeishuBindingRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_SETTINGS_CHANNELS_FEISHU_BINDING_CHANNEL, request);
    },
    async readWorkspaceSettings(request: ReadWorkspaceSettingsRequest = {}): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_READ_WORKSPACE_SETTINGS_CHANNEL, request);
    },
    async patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_WORKSPACE_SETTINGS_CHANNEL, request);
    },
    async patchWorkspaceCapability(request: PatchWorkspaceCapabilityRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_WORKSPACE_CAPABILITY_CHANNEL, request);
    },
    async patchThreadRuntime(request: PatchThreadRuntimeRequest): Promise<unknown> {
      return await ipcInvoker.invoke(THREAD_PATCH_THREAD_RUNTIME_CHANNEL, request);
    },
    onThreadUpdate(listener: (event: ThreadUpdateEvent) => void): () => void {
      if (!ipcInvoker.on || !ipcInvoker.off) {
        return () => {};
      }
      const handleUpdate = (_event: unknown, payload: unknown): void => {
        if (!payload || typeof payload !== "object") {
          return;
        }
        const next = payload as Partial<ThreadUpdateEvent>;
        listener({
          workspacePath: String(next.workspacePath ?? ""),
          threadId: String(next.threadId ?? ""),
        });
      };
      ipcInvoker.on(THREAD_UPDATED_CHANNEL, handleUpdate);
      return () => {
        ipcInvoker.off?.(THREAD_UPDATED_CHANNEL, handleUpdate);
      };
    },
  };
}

export function installThreadSurfaceBridge(module: ElectronPreloadModuleLike): void {
  module.contextBridge.exposeInMainWorld(
    "msgcodeThreadSurface",
    createThreadSurfaceBridge(createThreadSurfaceIpcWhitelist(module.ipcRenderer)),
  );
}

if (typeof process.versions.electron === "string") {
  const electronModule = require("electron") as ElectronPreloadModuleLike;
  installThreadSurfaceBridge({
    contextBridge: electronModule.contextBridge,
    ipcRenderer: electronModule.ipcRenderer,
  });
}
