// Bridge封装：复用现有 window.msgcodeThreadSurface
// 类型从 thread-surface-bridge 推断，不改合同

import type {
  CreateThreadRequest,
  CreateWorkspaceRequest,
  OpenSettingsWindowRequest,
  PatchSettingsCapabilityPreferencesRequest,
  PatchSettingsIdentityRequest,
  PatchSettingsChannelsFeishuBindingRequest,
  PatchSettingsChannelsFeishuRequest,
  ProbeSettingsProviderRequest,
  PatchGlobalSettingsRequest,
  PatchRuntimeGlobalWorkspaceRequest,
  PatchSettingsProvidersRequest,
  PatchThreadRuntimeRequest,
  PatchWorkspaceCapabilityRequest,
  PatchWorkspaceSettingsRequest,
  ReadWorkspaceSettingsRequest,
  ThreadSurfaceBridge,
  ThreadSurfaceRunCommandRequest,
  SendThreadInputRequest,
  ShowPathInFinderRequest,
  SetWorkspaceMemoryEnabledRequest,
  ThreadUpdateEvent,
} from '../../electron/thread-surface-bridge.js';

// 类型声明（从 preload.ts 暴露的全局变量）
declare global {
  interface Window {
    msgcodeThreadSurface: ThreadSurfaceBridge;
  }
}

// 封装成 Svelte-friendly API
export const bridge = {
  async runCommand<T = unknown>(request: ThreadSurfaceRunCommandRequest): Promise<T> {
    return await window.msgcodeThreadSurface.runCommand(request) as T;
  },

  async sendThreadInput(request: SendThreadInputRequest): Promise<void> {
    await window.msgcodeThreadSurface.sendThreadInput(request);
  },

  async showPathInFinder(request: ShowPathInFinderRequest): Promise<void> {
    await window.msgcodeThreadSurface.showPathInFinder(request);
  },

  async openSettingsWindow(request: OpenSettingsWindowRequest = {}): Promise<void> {
    await window.msgcodeThreadSurface.openSettingsWindow(request);
  },

  async createWorkspace<T = unknown>(request: CreateWorkspaceRequest = {}): Promise<T> {
    return await window.msgcodeThreadSurface.createWorkspace(request) as T;
  },

  async createThread<T = unknown>(request: CreateThreadRequest): Promise<T> {
    return await window.msgcodeThreadSurface.createThread(request) as T;
  },

  async setWorkspaceMemoryEnabled(request: SetWorkspaceMemoryEnabledRequest): Promise<void> {
    await window.msgcodeThreadSurface.setWorkspaceMemoryEnabled(request);
  },

  async patchGlobalSettings<T = unknown>(request: PatchGlobalSettingsRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchGlobalSettings(request) as T;
  },

  async patchRuntimeGlobalWorkspace<T = unknown>(request: PatchRuntimeGlobalWorkspaceRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchRuntimeGlobalWorkspace(request) as T;
  },

  async patchSettingsProviders<T = unknown>(request: PatchSettingsProvidersRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchSettingsProviders(request) as T;
  },

  async probeSettingsProvider<T = unknown>(request: ProbeSettingsProviderRequest): Promise<T> {
    return await window.msgcodeThreadSurface.probeSettingsProvider(request) as T;
  },

  async patchSettingsChannelsFeishu<T = unknown>(request: PatchSettingsChannelsFeishuRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchSettingsChannelsFeishu(request) as T;
  },

  async patchSettingsIdentity<T = unknown>(request: PatchSettingsIdentityRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchSettingsIdentity(request) as T;
  },

  async patchSettingsCapabilityPreferences<T = unknown>(request: PatchSettingsCapabilityPreferencesRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchSettingsCapabilityPreferences(request) as T;
  },

  async patchSettingsChannelsFeishuBinding<T = unknown>(request: PatchSettingsChannelsFeishuBindingRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchSettingsChannelsFeishuBinding(request) as T;
  },

  async readWorkspaceSettings<T = unknown>(request: ReadWorkspaceSettingsRequest = {}): Promise<T> {
    return await window.msgcodeThreadSurface.readWorkspaceSettings(request) as T;
  },

  async patchWorkspaceSettings<T = unknown>(request: PatchWorkspaceSettingsRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchWorkspaceSettings(request) as T;
  },

  async patchWorkspaceCapability<T = unknown>(request: PatchWorkspaceCapabilityRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchWorkspaceCapability(request) as T;
  },

  async patchThreadRuntime<T = unknown>(request: PatchThreadRuntimeRequest): Promise<T> {
    return await window.msgcodeThreadSurface.patchThreadRuntime(request) as T;
  },

  onThreadUpdate(callback: (event: ThreadUpdateEvent) => void): () => void {
    return window.msgcodeThreadSurface.onThreadUpdate(callback);
  }
};

export type {
  PatchGlobalSettingsRequest,
  PatchRuntimeGlobalWorkspaceRequest,
  PatchSettingsChannelsFeishuBindingRequest,
  PatchSettingsCapabilityPreferencesRequest,
  PatchSettingsChannelsFeishuRequest,
  PatchSettingsIdentityRequest,
  ProbeSettingsProviderRequest,
  PatchSettingsProvidersRequest,
  PatchThreadRuntimeRequest,
  PatchWorkspaceCapabilityRequest,
  PatchWorkspaceSettingsRequest,
};
