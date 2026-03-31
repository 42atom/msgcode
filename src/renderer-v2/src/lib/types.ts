// Bridge envelope 类型（从 v1 renderer 等价复制，不自行发明）
// 用途：renderer-v2 通过 bridge.runCommand 读取 workspace/tree/thread/shared 真相

export type ThreadSurfaceSection = "workspace" | "base" | "neighbor";

export type SettingsTheme = "system" | "light" | "dark";
export type SettingsDensity = "compact" | "standard";
export type SettingsCompletionNotification = "always" | "unfocused-only" | "off";
export type SettingsLongTextSendKey = "enter" | "cmd-enter";

export interface DiagnosticLike {
  code?: string;
  message?: string;
  hint?: string;
  details?: Record<string, unknown>;
}

export interface RendererSelectOption {
  value: string;
  label: string;
}

export interface RendererSettingsData {
  version?: number;
  appearance?: {
    theme?: SettingsTheme;
    density?: SettingsDensity;
    motionEnabled?: boolean;
  };
  notifications?: {
    completionPolicy?: SettingsCompletionNotification;
    soundEnabled?: boolean;
  };
  input?: {
    enterToSend?: boolean;
    longTextSendKey?: SettingsLongTextSendKey;
  };
  window?: {
    preventSleepWhileRunning?: boolean;
  };
  updatedAtMs?: number;
}

export interface RendererSettingsFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererSettingsData;
}

export interface SettingsEnvelope {
  data?: {
    configDir?: string;
    settings?: RendererSettingsFile;
  };
  warnings?: DiagnosticLike[];
}

export interface RendererWorkspaceSettingsData {
  provider?: {
    local?: string;
    api?: string;
    localOptions?: RendererSelectOption[];
    apiOptions?: RendererSelectOption[];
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

export interface RendererWorkspaceSettingsFile {
  path?: string;
  exists?: boolean;
  source?: string;
  workspacePath?: string;
  workspaceRoot?: string;
  defaultWorkspacePath?: string;
  data?: RendererWorkspaceSettingsData;
}

export interface WorkspaceSettingsEnvelope {
  data?: {
    workspace?: RendererWorkspaceSettingsFile;
  };
  warnings?: DiagnosticLike[];
}

// left + middle panel: workspace tree
export interface WorkspaceTreeItem {
  name: string;
  path: string;
  threads: Array<{ threadId: string; title: string; source: string }>;
}

export interface WorkspaceTreeEnvelope {
  data?: {
    workspaceRoot?: string;
    workspaces?: WorkspaceTreeItem[];
  };
  warnings?: DiagnosticLike[];
}

// middle panel: thread
export interface ThreadEnvelope {
  data?: {
    threadId?: string;
    thread?: {
      title?: string;
      source?: string;
      writable?: boolean;
      lastTurnAt?: string;
      messages?: Array<{ user?: string; assistant?: string }>;
    };
    workStatus?: {
      recentEntries?: unknown[];
    };
    schedules?: unknown[];
  };
}

// right panel: shared / profile
export interface ProfileEnvelope {
  data?: {
    workspacePath?: string;
    profile?: {
      sourcePath?: string;
      name?: string;
    };
    memory?: {
      enabled?: boolean;
      topK?: number;
      maxChars?: number;
    };
    soul?: {
      path?: string;
      exists?: boolean;
      content?: string;
    };
  };
}

// right panel: capabilities
export interface CapabilitiesEnvelope {
  data?: {
    capabilities?: Array<{
      id?: string;
      title?: string;
      configured?: boolean;
      source?: string;
      model?: string;
      note?: string;
    }>;
  };
}

// left/middle/right panel: hall
export interface HallEnvelope {
  data?: {
    workspacePath?: string;
    org?: {
      path?: string;
      exists?: boolean;
      name?: string;
      taxRegion?: string;
      uscc?: string;
    };
    runtime?: {
      appVersion?: string;
      configPath?: string;
      logPath?: string;
      summary?: {
        status?: string;
        warnings?: number;
        errors?: number;
      };
      categories?: Array<{
        key?: string;
        name?: string;
        status?: string;
        message?: string;
      }>;
    };
    packs?: {
      builtin?: Array<{
        id?: string;
        name?: string;
        version?: string;
        enabled?: boolean;
      }>;
      user?: Array<{
        id?: string;
        name?: string;
        version?: string;
        enabled?: boolean;
      }>;
    };
    sites?: Array<{
      id?: string;
      title?: string;
      entry?: string;
      kind?: string;
      description?: string;
      sourcePath?: string;
    }>;
  };
}

// shared（profile + capabilities + hall + neighbor 聚合，由 runtime 并行读取）
export interface SharedEnvelope {
  data?: {
    workspacePath?: string;
    profile?: ProfileEnvelope["data"];
    capabilities?: CapabilitiesEnvelope["data"];
    hall?: HallEnvelope["data"];
    neighbor?: NeighborEnvelope["data"];
  };
}

// left/middle/right panel: neighbor
export interface NeighborEnvelope {
  data?: {
    workspacePath?: string;
    enabled?: boolean;
    configPath?: string;
    neighborsPath?: string;
    mailboxPath?: string;
    self?: {
      nodeId?: string;
      publicIdentity?: string;
    };
    summary?: {
      unreadCount?: number;
      lastMessageAt?: string;
      lastProbeAt?: string;
      reachableCount?: number;
    };
    neighbors?: Array<{
      nodeId?: string;
      displayName?: string;
      state?: string;
      unreadCount?: number;
      latencyMs?: number | null;
      lastProbeOk?: boolean | null;
    }>;
    mailbox?: {
      updatedAt?: string;
      entries?: Array<{
        at?: string;
        nodeId?: string;
        direction?: string;
        type?: string;
        summary?: string;
        unread?: boolean;
      }>;
    };
  };
}
