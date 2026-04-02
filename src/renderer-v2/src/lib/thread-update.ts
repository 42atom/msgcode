import type {
  ThreadSurfaceRunCommandRequest,
  ThreadUpdateEvent,
} from "../../electron/thread-surface-bridge.js";

export interface ThreadUpdateBridge {
  runCommand<T = unknown>(request: ThreadSurfaceRunCommandRequest): Promise<T>;
  onThreadUpdate(callback: (event: ThreadUpdateEvent) => void | Promise<void>): () => void;
}

export interface ActiveThreadSelection {
  workspace: string;
  workspacePath: string;
  threadId: string;
}

export interface ActiveThreadState<TThread> {
  getSelection(): ActiveThreadSelection;
  setThread(thread: TThread | null): void;
  clearPending(threadKey: string): void;
  onReloadError?(error: unknown): void;
}

function buildThreadKey(workspacePath: string, threadId: string): string {
  return `${workspacePath}::${threadId}`;
}

export function bindActiveThreadUpdates<TThread>(
  bridge: ThreadUpdateBridge,
  state: ActiveThreadState<TThread>,
): () => void {
  return bridge.onThreadUpdate(async (event) => {
    const selection = state.getSelection();
    const eventThreadKey = buildThreadKey(event.workspacePath, event.threadId);
    const currentThreadKey = buildThreadKey(selection.workspacePath, selection.threadId);

    if (eventThreadKey !== currentThreadKey) return;

    try {
      const refreshedThread = await bridge.runCommand<TThread>({
        command: "thread",
        workspace: selection.workspace,
        threadId: selection.threadId,
      });
      state.clearPending(eventThreadKey);
      state.setThread(refreshedThread ?? null);
    } catch (error) {
      state.onReloadError?.(error);
    }
  });
}
