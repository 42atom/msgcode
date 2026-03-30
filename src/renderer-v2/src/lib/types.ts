// Bridge envelope 类型（从 v1 renderer 等价复制，不自行发明）
// 用途：renderer-v2 通过 bridge.runCommand 读取 workspace/tree/thread/shared 真相

export type ThreadSurfaceSection = "workspace" | "base" | "neighbor";

// left + middle panel: workspace tree
export interface WorkspaceTreeItem {
  name: string;
  path: string;
  threads: Array<{ threadId: string; title: string }>;
}

export interface WorkspaceTreeEnvelope {
  data?: {
    workspaces?: WorkspaceTreeItem[];
  };
}

// middle panel: thread
export interface ThreadEnvelope {
  data?: {
    threadId?: string;
    thread?: {
      title?: string;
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
