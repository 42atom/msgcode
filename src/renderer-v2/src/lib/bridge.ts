// Bridge封装：复用现有 window.msgcodeThreadSurface
// 类型从 thread-surface-bridge 推断，不改合同

import type {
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

  async setWorkspaceMemoryEnabled(request: SetWorkspaceMemoryEnabledRequest): Promise<void> {
    await window.msgcodeThreadSurface.setWorkspaceMemoryEnabled(request);
  },

  onThreadUpdate(callback: (event: ThreadUpdateEvent) => void): () => void {
    return window.msgcodeThreadSurface.onThreadUpdate(callback);
  }
};
