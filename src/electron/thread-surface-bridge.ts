import type {
  AppearanceSettings,
  InputSettings,
  NotificationSettings,
  WindowSettings,
} from "../config/settings.js";

export type ThreadSurfaceCommand =
  | "settings"
  | "workspace-tree"
  | "thread"
  | "shared"
  | "profile"
  | "capabilities"
  | "hall"
  | "neighbor";

export interface SendThreadInputRequest {
  workspacePath: string;
  threadId: string;
  text: string;
}

export interface ShowPathInFinderRequest {
  path: string;
}

export interface OpenSettingsWindowRequest {
  route?: "/settings" | "/settings/workspace";
}

export interface CreateWorkspaceRequest {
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
  appearance?: Partial<AppearanceSettings>;
  notifications?: Partial<NotificationSettings>;
  input?: Partial<InputSettings>;
  window?: Partial<WindowSettings>;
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

export interface ThreadUpdateEvent {
  workspacePath: string;
  threadId: string;
}

export interface ThreadSurfaceGlobalRequest {
  command: "settings" | "workspace-tree";
}

export interface ThreadSurfaceThreadRequest {
  command: "thread";
  workspace: string;
  threadId: string;
}

export interface ThreadSurfaceWorkspaceRequest {
  command: "shared" | "profile" | "capabilities" | "hall" | "neighbor";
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
  readWorkspaceSettings(request: ReadWorkspaceSettingsRequest): Promise<unknown>;
  patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown>;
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

export function getReadWorkspaceSettingsChannel(): "msgcode:thread-read-workspace-settings" {
  return "msgcode:thread-read-workspace-settings";
}

export function getPatchWorkspaceSettingsChannel(): "msgcode:thread-patch-workspace-settings" {
  return "msgcode:thread-patch-workspace-settings";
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
  workspaceReadChannel = getReadWorkspaceSettingsChannel(),
  workspacePatchChannel = getPatchWorkspaceSettingsChannel(),
  settingsWindowChannel = getOpenSettingsWindowChannel(),
  createWorkspaceChannel = getCreateWorkspaceChannel(),
  createThreadChannel = getCreateThreadChannel(),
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
    async readWorkspaceSettings(request: ReadWorkspaceSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(workspaceReadChannel, request);
    },
    async patchWorkspaceSettings(request: PatchWorkspaceSettingsRequest): Promise<unknown> {
      return await ipcInvoker.invoke(workspacePatchChannel, request);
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
