// Bridge envelope 类型（从 v1 renderer 等价复制，不自行发明）
// 用途：renderer-v2 通过 bridge.runCommand 读取 workspace/tree/thread/shared 真相

export type ThreadSurfaceSection = "workspace" | "base" | "neighbor";

export type SettingsTheme = "system" | "light" | "dark";
export type SettingsDensity = "compact" | "standard";
export type SettingsCompletionNotification = "always" | "unfocused-only" | "off";
export type SettingsLongTextSendKey = "enter" | "cmd-enter";
export type SettingsLanguage = "zh" | "en";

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
  language?: SettingsLanguage;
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

export interface RendererProviderRecord {
  id?: string;
  kind?: "api" | "local";
  name?: string;
  protocol?: "openai-compatible" | "anthropic-compatible";
  baseUrl?: string;
  apiKeys?: RendererProviderKeyRecord[];
  enabled?: boolean;
  fallbackTextModel?: string;
  models?: Record<string, RendererProviderModelRecord>;
}

export interface RendererProviderKeyRecord {
  id?: string;
  label?: string;
  apiKey?: string;
  enabled?: boolean;
}

export interface RendererProviderModelRecord {
  id?: string;
  name?: string;
  enabled?: boolean;
  discovered?: boolean;
}

export interface RendererProviderCatalogEntry {
  id?: string;
  name?: string;
  kind?: "api" | "local";
  protocol?: "openai-compatible" | "anthropic-compatible";
  baseUrl?: string;
  builtin?: boolean;
  custom?: boolean;
  icon?: string;
}

export interface RendererProviderCatalogFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererProviderCatalogEntry[];
}

export interface RendererProvidersData {
  version?: number;
  updatedAtMs?: number;
  providers?: Record<string, RendererProviderRecord>;
}

export interface RendererProvidersFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererProvidersData;
}

export interface RendererAgentDefaultsData {
  version?: number;
  updatedAtMs?: number;
  activeLane?: "api" | "local" | "tmux";
  defaults?: {
    api?: {
      provider?: string;
      slots?: {
        text?: {
          model?: string;
        };
      };
    };
    local?: {
      provider?: string;
      slots?: {
        text?: {
          model?: string;
        };
        vision?: {
          model?: string;
        };
        embedding?: {
          model?: string;
        };
      };
    };
    tmux?: {
      client?: string;
    };
  };
  capabilities?: {
    brain?: {
      candidates?: Array<{
        providerId?: string;
        modelId?: string;
        enabled?: boolean;
      }>;
    };
    vision?: {
      candidates?: Array<{
        providerId?: string;
        modelId?: string;
        enabled?: boolean;
      }>;
    };
    tts?: {
      candidates?: Array<{
        providerId?: string;
        modelId?: string;
        enabled?: boolean;
      }>;
    };
    asr?: {
      candidates?: Array<{
        providerId?: string;
        modelId?: string;
        enabled?: boolean;
      }>;
    };
  };
}

export interface RendererAgentDefaultsFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererAgentDefaultsData;
}

export interface SettingsEnvelope {
  data?: {
    configDir?: string;
    defaultWorkspaceRoot?: string;
    settings?: RendererSettingsFile;
    runtimeGlobal?: RendererRuntimeGlobalFile;
    providerCatalog?: RendererProviderCatalogFile;
    providers?: RendererProvidersFile;
    agentDefaults?: RendererAgentDefaultsFile;
  };
  warnings?: DiagnosticLike[];
}

export interface RendererRuntimeGlobalData {
  version?: number;
  updatedAtMs?: number;
  workspace?: {
    root?: string;
    defaultDir?: string;
  };
  transports?: {
    enabled?: string[];
    feishu?: {
      appId?: string;
      appSecret?: string;
      encryptKey?: string;
      allowAll?: boolean;
    };
  };
  security?: {
    whitelist?: {
      phones?: string[];
      emails?: string[];
    };
    owner?: {
      onlyInGroup?: boolean;
      identifiers?: string[];
      primaryIds?: {
        imessage?: string[];
        feishu?: string[];
        telegram?: string[];
        discord?: string[];
      };
    };
  };
}

export interface RendererRuntimeGlobalFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererRuntimeGlobalData;
}

export interface RendererOwnerIdentityData {
  identifiers?: string[];
  primaryIds?: {
    imessage?: string[];
    feishu?: string[];
    telegram?: string[];
    discord?: string[];
  };
}

export interface RendererRouteEntry {
  channel?: "imessage" | "feishu" | "telegram" | "discord" | "unknown";
  externalChatId?: string;
  chatGuid?: string;
  chatId?: string;
  workspacePath?: string;
  workspaceUid?: string;
  label?: string;
  botType?: string;
  modelClient?: string;
  status?: "active" | "archived" | "paused";
  createdAt?: string;
  updatedAt?: string;
}

export interface RendererRoutesData {
  version?: number;
  routes?: Record<string, RendererRouteEntry>;
}

export interface RendererRoutesFile {
  path?: string;
  exists?: boolean;
  source?: string;
  data?: RendererRoutesData;
}

export interface RendererChannelWorkspaceOption {
  label?: string;
  path?: string;
}

export interface RendererFeishuBindingRecord {
  channel?: "feishu";
  externalChatId?: string;
  chatGuid?: string;
  chatId?: string;
  workspacePath?: string;
  workspaceLabel?: string;
  status?: "active" | "archived" | "paused";
  botType?: string;
  modelClient?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SettingsChannelsEnvelope {
  data?: {
    configDir?: string;
    runtimeGlobal?: RendererRuntimeGlobalFile;
    routes?: RendererRoutesFile;
    workspaces?: RendererChannelWorkspaceOption[];
    feishu?: {
      enabled?: boolean;
      appId?: string;
      appSecret?: string;
      encryptKey?: string;
      allowAll?: boolean;
      status?: "ready" | "incomplete" | "disabled";
      bindings?: RendererFeishuBindingRecord[];
    };
  };
  warnings?: DiagnosticLike[];
}

export interface SettingsIdentityEnvelope {
  data?: {
    configDir?: string;
    runtimeGlobal?: RendererRuntimeGlobalFile;
    owner?: RendererOwnerIdentityData;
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

export interface RendererWorkspaceIdentityRecord {
  sourcePath?: string;
  channel?: string;
  chatId?: string;
  senderId?: string;
  alias?: string;
  role?: string;
  notes?: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
}

export interface RendererWorkspacePendingPerson {
  channel?: string;
  chatId?: string;
  senderId?: string;
  username?: string;
  displayName?: string;
  seenAt?: string;
  sourcePath?: string;
}

export interface WorkspacePeopleEnvelope {
  data?: {
    workspacePath?: string;
    sourceDir?: string;
    pendingPath?: string;
    counts?: {
      people?: number;
      pending?: number;
    };
    people?: RendererWorkspaceIdentityRecord[];
    pending?: RendererWorkspacePendingPerson[];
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
      runtime?: {
        kind?: "agent" | "tmux";
        provider?: string;
        model?: string;
      };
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
      fixHint?: string;
    }>;
  };
    assets?: Array<{
      id?: string;
      title?: string;
      source?: string;
      status?: "installed" | "missing" | "broken";
      summary?: string;
      hint?: string;
      action?: "none" | "configure" | "install";
    }>;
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
