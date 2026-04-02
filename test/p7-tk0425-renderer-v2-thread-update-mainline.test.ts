import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { bindActiveThreadUpdates } from "../src/renderer-v2/src/lib/thread-update.js";

function buildThreadKey(workspacePath: string, threadId: string): string {
  return `${workspacePath}::${threadId}`;
}

describe("tk0425: renderer-v2 thread update mainline", () => {
  let thread: unknown = null;
  let pendingThreads = new Set<string>();
  let pendingErrors = new Map<string, string>();

  beforeEach(() => {
    thread = null;
    pendingThreads = new Set<string>();
    pendingErrors = new Map<string, string>();
  });

  afterEach(() => {
    thread = null;
    pendingThreads = new Set<string>();
    pendingErrors = new Map<string, string>();
  });

  it("refreshes the active thread and returns a cleanup disposer", async () => {
    const requests: Array<{ command: string; workspace?: string; threadId?: string }> = [];
    let handler: ((event: { workspacePath: string; threadId: string }) => Promise<void>) | undefined;
    let unsubscribed = false;

    const activeThreadKey = buildThreadKey("/tmp/family", "thread-1");
    pendingThreads.add(activeThreadKey);
    pendingErrors.set(activeThreadKey, "still waiting");

    const unsubscribe = bindActiveThreadUpdates({
      onThreadUpdate(callback) {
        handler = callback as typeof handler;
        return () => {
          unsubscribed = true;
        };
      },
      async runCommand(request) {
        requests.push(request as Array<{ command: string; workspace?: string; threadId?: string }>[number]);
        return {
          data: {
            threadId: "thread-1",
            thread: {
              title: "Refreshed thread",
              writable: true,
              messages: [{ assistant: "updated" }],
            },
          },
        };
      },
    }, {
      getSelection() {
        return {
          workspace: "family",
          workspacePath: "/tmp/family",
          threadId: "thread-1",
        };
      },
      setThread(nextThread) {
        thread = nextThread;
      },
      clearPending(threadKey) {
        pendingThreads.delete(threadKey);
        pendingErrors.delete(threadKey);
      },
    });

    await handler?.({ workspacePath: "/tmp/family", threadId: "thread-1" });

    expect(requests).toEqual([
      {
        command: "thread",
        workspace: "family",
        threadId: "thread-1",
      },
    ]);
    expect((thread as { data?: { thread?: { messages?: Array<{ assistant?: string }> } } })?.data?.thread?.messages).toEqual([{ assistant: "updated" }]);
    expect(pendingThreads.has(activeThreadKey)).toBe(false);
    expect(pendingErrors.has(activeThreadKey)).toBe(false);

    unsubscribe();
    expect(unsubscribed).toBe(true);
  });

  it("clears pending before publishing refreshed thread state", async () => {
    const order: string[] = [];
    let handler: ((event: { workspacePath: string; threadId: string }) => Promise<void>) | undefined;

    bindActiveThreadUpdates({
      onThreadUpdate(callback) {
        handler = callback as typeof handler;
        return () => {};
      },
      async runCommand() {
        order.push("runCommand");
        return {
          data: {
            thread: {
              messages: [{ assistant: "done" }],
            },
          },
        };
      },
    }, {
      getSelection() {
        return {
          workspace: "family",
          workspacePath: "/tmp/family",
          threadId: "thread-1",
        };
      },
      clearPending() {
        order.push("clearPending");
      },
      setThread() {
        order.push("setThread");
      },
    });

    await handler?.({ workspacePath: "/tmp/family", threadId: "thread-1" });

    expect(order).toEqual(["runCommand", "clearPending", "setThread"]);
  });

  it("ignores updates for non-active threads", async () => {
    const requests: Array<{ command: string; workspace?: string; threadId?: string }> = [];
    let handler: ((event: { workspacePath: string; threadId: string }) => Promise<void>) | undefined;

    bindActiveThreadUpdates({
      onThreadUpdate(callback) {
        handler = callback as typeof handler;
        return () => {};
      },
      async runCommand(request) {
        requests.push(request as Array<{ command: string; workspace?: string; threadId?: string }>[number]);
        return null;
      },
    }, {
      getSelection() {
        return {
          workspace: "family",
          workspacePath: "/tmp/family",
          threadId: "thread-1",
        };
      },
      setThread(nextThread) {
        thread = nextThread;
      },
      clearPending() {},
    });

    await handler?.({ workspacePath: "/tmp/family", threadId: "thread-2" });

    expect(requests).toEqual([]);
  });
});
