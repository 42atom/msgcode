import type { ProviderKind, ProviderProtocol } from "../config/provider-catalog.js";
import type {
  AppearanceSettings,
  InputSettings,
  NotificationSettings,
  SettingsLanguage,
  WindowSettings,
} from "../config/settings.js";

export type ThreadSurfaceCommand =
  | "settings"
  | "settings-identity"
  | "settings-channels"
  | "workspace-tree"
  | "thread"
  | "shared"
  | "profile"
  | "capabilities"
  | "hall"
  | "neighbor"
  | "people";

export interface SendThreadInputRequest {
  workspacePath: string;
  threadId: string;
  text: string;
}

export interface ShowPathInFinderRequest {
  path: string;
}

export interface OpenSettingsWindowRequest {
  route?:
    | "/settings"
    | "/settings/capabilities"
    | "/settings/my-identity"
    | "/settings/workspace"
    | "/settings/channels/feishu"
    | "/settings/channels/telegram"
    | "/settings/channels/discord";
}

export interface CreateWorkspaceRequest {
  workspaceRoot?: string;
  name?: string;
}

export interface CreateThreadRequest {
  workspacePath: string;
  title?: string;
}

export interface SetWorkspaceMemoryEnabledRequest {
  workspacePath: string;
  enabled: boolean;
}

export interface PatchGlobalSettingsRequest {
  language?: SettingsLanguage;
  appearance?: Partial<AppearanceSettings>;
  notifications?: Partial<NotificationSettings>;
  input?: Partial<InputSettings>;
  window?: Partial<WindowSettings>;
}

export interface PatchRuntimeGlobalWorkspaceRequest {
  workspaceRoot: string;
}

export interface PatchSettingsProvidersRequest {
  providerId?: string;
  removeProvider?: boolean;
  provider?: {
    id?: string;
    name?: string;
    kind?: ProviderKind;
    protocol?: ProviderProtocol;
    baseUrl?: string;
    apiKeys?: Array<{
      id: string;
      label?: string;
      apiKey?: string;
      enabled?: boolean;
    }>;
    enabled?: boolean;
    fallbackTextModel?: string;
    models?: Array<{
      id: string;
      name?: string;
      enabled?: boolean;
      discovered?: boolean;
    }>;
  };
  defaults?: {
    api?: {
      provider?: string;
    };
    local?: {
      provider?: string;
    };
  };
}

export interface ProbeSettingsProviderRequest {
  providerId: string;
  provider?: PatchSettingsProvidersRequest["provider"];
  persistModels?: boolean;
}

export interface ProbeSettingsProviderResult {
  providerId: string;
  kind: "api" | "local";
  status: "ok" | "error";
  message: string;
  latencyMs: number;
  checkedAtMs: number;
  modelCount: number;
  suggestedTextModel?: string;
  models: Array<{
    id: string;
    label: string;
  }>;
}

export interface PatchSettingsChannelsFeishuRequest {
  enabled?: boolean;
  appId?: string;
  appSecret?: string;
  encryptKey?: string;
  allowAll?: boolean;
}

export interface PatchSettingsIdentityRequest {
  owner?: {
    identifiers?: string[];
    primaryIds?: {
      imessage?: string[];
      feishu?: string[];
      telegram?: string[];
      discord?: string[];
    };
  };
}

export interface PatchSettingsCapabilityPreferencesRequest {
  capabilities?: {
    brain?: {
      candidates?: Array<{
        providerId: string;
        modelId: string;
        enabled?: boolean;
      }>;
    };
    vision?: {
      candidates?: Array<{
        providerId: string;
        modelId: string;
        enabled?: boolean;
      }>;
    };
  };
}

export interface PatchSettingsChannelsFeishuBindingRequest {
  chatGuid: string;
  workspacePath?: string;
  status?: "active" | "paused" | "archived";
  unbind?: boolean;
}

export interface ReadWorkspaceSettingsRequest {
  workspacePath?: string;
}

export interface PatchWorkspaceSettingsRequest {
  workspacePath: string;
  provider?: {
    local?: string;
    api?: string;
  };
  runtime?: {
    kind?: "agent" | "tmux";
  };
  agent?: {
    conflictMode?: "full" | "assisted";
  };
  memory?: {
    injectEnabled?: boolean;
  };
}

export interface PatchWorkspaceCapabilityRequest {
  workspacePath: string;
  capabilityId: "brain" | "vision" | "tts";
  model?: string;
  clear?: boolean;
}

export interface PatchThreadRuntimeRequest {
  workspacePath: string;
  threadId: string;
  runtime?: {
    kind?: "agent" | "tmux";
    provider?: string;
    model?: string;
  };
  clearModel?: boolean;
}

export interface ThreadUpdateEvent {
  workspacePath: string;
  threadId: string;
}

export interface ThreadSurfaceGlobalRequest {
  command: "settings" | "settings-identity" | "settings-channels" | "workspace-tree";
}

export interface ThreadSurfaceThreadRequest {
  command: "thread";
  workspace: string;
  threadId: string;
}

export interface ThreadSurfaceWorkspaceRequest {
  command: "shared" | "profile" | "capabilities" | "hall" | "neighbor" | "people";
  workspace: string;
}

export type ThreadSurfaceRunCommandRequest =
  | ThreadSurfaceGlobalRequest
  | ThreadSurfaceThreadRequest
  | ThreadSurfaceWorkspaceRequest;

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
  readWorkspaceSettings(request: ReadWorkspaceSettingsRequest): Promise<unknown>;
  patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown>;
  patchWorkspaceCapability(request: PatchWorkspaceCapabilityRequest): Promise<unknown>;
  patchThreadRuntime(request: PatchThreadRuntimeRequest): Promise<unknown>;
  onThreadUpdate(listener: (event: ThreadUpdateEvent) => void): () => void;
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

export function buildThreadSurfaceCliArgs(request: ThreadSurfaceRunCommandRequest): string[] {
  switch (request.command) {
    case "settings":
      return ["appliance", "settings-global", "--json"];
    case "settings-identity":
      return ["appliance", "settings-identity", "--json"];
    case "settings-channels":
      return ["appliance", "settings-channels", "--json"];
    case "workspace-tree":
      return ["appliance", "workspace-tree", "--json"];
    case "thread": {
      const workspace = request.workspace.trim();
      if (!workspace) {
        throw new Error(`Thread surface bridge requires workspace for ${request.command} command`);
      }
      const threadId = request.threadId.trim();
      if (!threadId) {
        throw new Error("Thread surface bridge requires threadId for thread command");
      }

      return [
        "appliance",
        "thread",
        "--workspace",
        workspace,
        "--thread-id",
        threadId,
        "--json",
      ];
    }
    default: {
      const workspaceRequest = request as ThreadSurfaceWorkspaceRequest;
      const workspace = workspaceRequest.workspace.trim();
      if (!workspace) {
        throw new Error(`Thread surface bridge requires workspace for ${workspaceRequest.command} command`);
      }

      return [
        "appliance",
        workspaceRequest.command,
        "--workspace",
        workspace,
        "--json",
      ];
    }
  }
}

export function getThreadSurfaceReadChannel(): "msgcode:thread-surface-run-command" {
  return "msgcode:thread-surface-run-command";
}

export function getSendThreadInputChannel(): "msgcode:thread-send-input" {
  return "msgcode:thread-send-input";
}

export function getShowPathInFinderChannel(): "msgcode:thread-show-in-finder" {
  return "msgcode:thread-show-in-finder";
}

export function getOpenSettingsWindowChannel(): "msgcode:thread-open-settings-window" {
  return "msgcode:thread-open-settings-window";
}

export function getCreateWorkspaceChannel(): "msgcode:thread-create-workspace" {
  return "msgcode:thread-create-workspace";
}

export function getCreateThreadChannel(): "msgcode:thread-create-thread" {
  return "msgcode:thread-create-thread";
}

export function getSetWorkspaceMemoryEnabledChannel(): "msgcode:thread-set-workspace-memory-enabled" {
  return "msgcode:thread-set-workspace-memory-enabled";
}

export function getPatchGlobalSettingsChannel(): "msgcode:thread-patch-global-settings" {
  return "msgcode:thread-patch-global-settings";
}

export function getPatchRuntimeGlobalWorkspaceChannel(): "msgcode:thread-patch-runtime-global-workspace" {
  return "msgcode:thread-patch-runtime-global-workspace";
}

export function getPatchSettingsProvidersChannel(): "msgcode:thread-patch-settings-providers" {
  return "msgcode:thread-patch-settings-providers";
}

export function getProbeSettingsProviderChannel(): "msgcode:thread-probe-settings-provider" {
  return "msgcode:thread-probe-settings-provider";
}

export function getPatchSettingsChannelsFeishuChannel(): "msgcode:thread-patch-settings-channels-feishu" {
  return "msgcode:thread-patch-settings-channels-feishu";
}

export function getPatchSettingsIdentityChannel(): "msgcode:thread-patch-settings-identity" {
  return "msgcode:thread-patch-settings-identity";
}

export function getPatchSettingsCapabilityPreferencesChannel(): "msgcode:thread-patch-settings-capability-preferences" {
  return "msgcode:thread-patch-settings-capability-preferences";
}

export function getPatchSettingsChannelsFeishuBindingChannel(): "msgcode:thread-patch-settings-channels-feishu-binding" {
  return "msgcode:thread-patch-settings-channels-feishu-binding";
}

export function getReadWorkspaceSettingsChannel(): "msgcode:thread-read-workspace-settings" {
  return "msgcode:thread-read-workspace-settings";
}

export function getPatchWorkspaceSettingsChannel(): "msgcode:thread-patch-workspace-settings" {
  return "msgcode:thread-patch-workspace-settings";
}

export function getPatchWorkspaceCapabilityChannel(): "msgcode:thread-patch-workspace-capability" {
  return "msgcode:thread-patch-workspace-capability";
}

export function getPatchThreadRuntimeChannel(): "msgcode:thread-patch-runtime" {
  return "msgcode:thread-patch-runtime";
}

export function getThreadUpdateChannel(): "msgcode:thread-updated" {
  return "msgcode:thread-updated";
}

export function createThreadSurfaceBridge(
  ipcInvoker: IpcInvokeLike & Partial<IpcSubscribeLike>,
  readChannel = getThreadSurfaceReadChannel(),
  writeChannel = getSendThreadInputChannel(),
  pathChannel = getShowPathInFinderChannel(),
  memoryChannel = getSetWorkspaceMemoryEnabledChannel(),
  updateChannel = getThreadUpdateChannel(),
  settingsChannel = getPatchGlobalSettingsChannel(),
  runtimeGlobalWorkspaceChannel = getPatchRuntimeGlobalWorkspaceChannel(),
  workspaceReadChannel = getReadWorkspaceSettingsChannel(),
  workspacePatchChannel = getPatchWorkspaceSettingsChannel(),
  workspaceCapabilityPatchChannel = getPatchWorkspaceCapabilityChannel(),
  threadRuntimePatchChannel = getPatchThreadRuntimeChannel(),
  settingsWindowChannel = getOpenSettingsWindowChannel(),
  createWorkspaceChannel = getCreateWorkspaceChannel(),
  createThreadChannel = getCreateThreadChannel(),
  providerSettingsChannel = getPatchSettingsProvidersChannel(),
  providerProbeChannel = getProbeSettingsProviderChannel(),
  channelsFeishuPatchChannel = getPatchSettingsChannelsFeishuChannel(),
  settingsIdentityPatchChannel = getPatchSettingsIdentityChannel(),
  settingsCapabilityPreferencesPatchChannel = getPatchSettingsCapabilityPreferencesChannel(),
  channelsFeishuBindingPatchChannel = getPatchSettingsChannelsFeishuBindingChannel(),
): ThreadSurfaceBridge {
  return {
    mode: "live",
    async runCommand(request: ThreadSurfaceRunCommandRequest): Promise<unknown> {
      return await ipcInvoker.invoke(readChannel, request);
    },
    async sendThreadInput(request: SendThreadInputRequest): Promise<void> {
      await ipcInvoker.invoke(writeChannel, request);
    },
    async showPathInFinder(request: ShowPathInFinderRequest): Promise<void> {
      await ipcInvoker.invoke(pathChannel, request);
    },
    async openSettingsWindow(request: OpenSettingsWindowRequest = {}): Promise<void> {
      await ipcInvoker.invoke(settingsWindowChannel, request);
    },
    async createWorkspace(request: CreateWorkspaceRequest = {}): Promise<unknown> {
      return await ipcInvoker.invoke(createWorkspaceChannel, request);
    },
    async createThread(request: CreateThreadRequest): Promise<unknown> {
      return await ipcInvoker.invoke(createThreadChannel, request);
    },
    async setWorkspaceMemoryEnabled(request: SetWorkspaceMemoryEnabledRequest): Promise<void> {
      await ipcInvoker.invoke(memoryChannel, request);
    },
    async patchGlobalSettings(request: PatchGlobalSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(settingsChannel, request);
    },
    async patchRuntimeGlobalWorkspace(request: PatchRuntimeGlobalWorkspaceRequest): Promise<unknown> {
      return await ipcInvoker.invoke(runtimeGlobalWorkspaceChannel, request);
    },
    async patchSettingsProviders(request: PatchSettingsProvidersRequest): Promise<unknown> {
      return await ipcInvoker.invoke(providerSettingsChannel, request);
    },
    async probeSettingsProvider(request: ProbeSettingsProviderRequest): Promise<unknown> {
      return await ipcInvoker.invoke(providerProbeChannel, request);
    },
    async patchSettingsChannelsFeishu(request: PatchSettingsChannelsFeishuRequest): Promise<unknown> {
      return await ipcInvoker.invoke(channelsFeishuPatchChannel, request);
    },
    async patchSettingsIdentity(request: PatchSettingsIdentityRequest): Promise<unknown> {
      return await ipcInvoker.invoke(settingsIdentityPatchChannel, request);
    },
    async patchSettingsCapabilityPreferences(request: PatchSettingsCapabilityPreferencesRequest): Promise<unknown> {
      return await ipcInvoker.invoke(settingsCapabilityPreferencesPatchChannel, request);
    },
    async patchSettingsChannelsFeishuBinding(request: PatchSettingsChannelsFeishuBindingRequest): Promise<unknown> {
      return await ipcInvoker.invoke(channelsFeishuBindingPatchChannel, request);
    },
    async readWorkspaceSettings(request: ReadWorkspaceSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(workspaceReadChannel, request);
    },
    async patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(workspacePatchChannel, request);
    },
    async patchWorkspaceCapability(request: PatchWorkspaceCapabilityRequest): Promise<unknown> {
      return await ipcInvoker.invoke(workspaceCapabilityPatchChannel, request);
    },
    async patchThreadRuntime(request: PatchThreadRuntimeRequest): Promise<unknown> {
      return await ipcInvoker.invoke(threadRuntimePatchChannel, request);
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
      ipcInvoker.on(updateChannel, handleUpdate);
      return () => {
        ipcInvoker.off?.(updateChannel, handleUpdate);
      };
    },
  };
}
