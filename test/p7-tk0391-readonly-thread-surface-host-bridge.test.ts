import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSendThreadInputCliCommand, buildThreadSurfaceCliCommand } from "../src/electron/main.js";
import {
  getCreateThreadChannel,
  getCreateWorkspaceChannel,
  createThreadSurfaceBridge,
  getOpenSettingsWindowChannel,
  getPatchGlobalSettingsChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getShowPathInFinderChannel,
  getSendThreadInputChannel,
  getThreadSurfaceReadChannel,
  getThreadUpdateChannel,
} from "../src/electron/thread-surface-bridge.js";

describe("thread surface host bridge slice", () => {
  it("invokes the shared readonly channel through the preload bridge", async () => {
    const ipcRenderer = {
      async invoke(channel: string, request: unknown) {
        return { channel, request };
      },
    };
    const bridge = createThreadSurfaceBridge(
      ipcRenderer as never,
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
    );

    expect(bridge.mode).toBe("live");
    await expect(bridge.runCommand({ command: "workspace-tree" })).resolves.toEqual({
      channel: "msgcode:thread-surface-run-command",
      request: { command: "workspace-tree" },
    });
    await expect(bridge.runCommand({ command: "settings" })).resolves.toEqual({
      channel: "msgcode:thread-surface-run-command",
      request: { command: "settings" },
    });
    await expect(
      bridge.patchGlobalSettings({
        appearance: {
          theme: "dark",
        },
      }),
    ).resolves.toEqual({
      channel: "msgcode:thread-patch-global-settings",
      request: {
        appearance: {
          theme: "dark",
        },
      },
    });
  });

  it("invokes the finder channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const ipcRenderer = {
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return null;
      },
    };
    const bridge = createThreadSurfaceBridge(
      ipcRenderer as never,
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
      getShowPathInFinderChannel(),
      getSetWorkspaceMemoryEnabledChannel(),
      getThreadUpdateChannel(),
      getPatchGlobalSettingsChannel(),
    );

    await expect(
      bridge.showPathInFinder({
        path: "/tmp/family/.msgcode/SOUL.md",
      }),
    ).resolves.toBeUndefined();

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-show-in-finder",
        request: { path: "/tmp/family/.msgcode/SOUL.md" },
      },
    ]);
  });

  it("invokes the settings window channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const ipcRenderer = {
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return null;
      },
    };
    const bridge = createThreadSurfaceBridge(
      ipcRenderer as never,
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
      getShowPathInFinderChannel(),
      getSetWorkspaceMemoryEnabledChannel(),
      getThreadUpdateChannel(),
      getPatchGlobalSettingsChannel(),
      undefined,
      undefined,
      getOpenSettingsWindowChannel(),
    );

    await expect(
      bridge.openSettingsWindow({
        route: "/settings/workspace",
      }),
    ).resolves.toBeUndefined();

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-open-settings-window",
        request: { route: "/settings/workspace" },
      },
    ]);
  });

  it("invokes the workspace memory channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const ipcRenderer = {
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return null;
      },
    };
    const bridge = createThreadSurfaceBridge(
      ipcRenderer as never,
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
      getShowPathInFinderChannel(),
      getSetWorkspaceMemoryEnabledChannel(),
      getThreadUpdateChannel(),
      getPatchGlobalSettingsChannel(),
    );

    await expect(
      bridge.setWorkspaceMemoryEnabled({
        workspacePath: "/tmp/family",
        enabled: false,
      }),
    ).resolves.toBeUndefined();

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-set-workspace-memory-enabled",
        request: { workspacePath: "/tmp/family", enabled: false },
      },
    ]);
  });

  it("invokes the desktop workspace and thread creation channels through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const ipcRenderer = {
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    };
    const bridge = createThreadSurfaceBridge(
      ipcRenderer as never,
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
      getShowPathInFinderChannel(),
      getSetWorkspaceMemoryEnabledChannel(),
      getThreadUpdateChannel(),
      getPatchGlobalSettingsChannel(),
      undefined,
      undefined,
      getOpenSettingsWindowChannel(),
      getCreateWorkspaceChannel(),
      getCreateThreadChannel(),
    );

    await expect(bridge.createWorkspace()).resolves.toEqual({ ok: true });
    await expect(bridge.createThread({ workspacePath: "/tmp/family" })).resolves.toEqual({ ok: true });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-create-workspace",
        request: {},
      },
      {
        channel: "msgcode:thread-create-thread",
        request: { workspacePath: "/tmp/family" },
      },
    ]);
  });

  it("subscribes thread updates through the preload bridge", () => {
    const listeners = new Map<string, (_event: unknown, payload: unknown) => void>();
    const removed: string[] = [];
    const bridge = createThreadSurfaceBridge(
      {
        async invoke() {
          return null;
        },
        on(channel, listener) {
          listeners.set(channel, listener);
        },
        off(channel) {
          removed.push(channel);
        },
      },
      getThreadSurfaceReadChannel(),
      getSendThreadInputChannel(),
      getShowPathInFinderChannel(),
      getSetWorkspaceMemoryEnabledChannel(),
      getThreadUpdateChannel(),
    );

    const events: Array<{ workspacePath: string; threadId: string }> = [];
    const dispose = bridge.onThreadUpdate((event) => {
      events.push(event);
    });

    listeners.get(getThreadUpdateChannel())?.({}, {
      workspacePath: "/tmp/family",
      threadId: "thread-1",
    });
    dispose();

    expect(events).toEqual([{ workspacePath: "/tmp/family", threadId: "thread-1" }]);
    expect(removed).toEqual([getThreadUpdateChannel()]);
  });

  it("builds thread surface cli invocations from the shared runtime entry", () => {
    const workspaceTree = buildThreadSurfaceCliCommand(
      { command: "workspace-tree" },
      {
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );
    expect(workspaceTree.command).toBe("/usr/local/bin/node");
    expect(workspaceTree.args.slice(-3)).toEqual(["appliance", "workspace-tree", "--json"]);
    expect(workspaceTree.cwd).toBe("/Users/admin/GitProjects/msgcode");

    const settings = buildThreadSurfaceCliCommand(
      { command: "settings" },
      {
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );
    expect(settings.command).toBe("/usr/local/bin/node");
    expect(settings.args.slice(-3)).toEqual(["appliance", "settings-global", "--json"]);

    const settingsChannels = buildThreadSurfaceCliCommand(
      { command: "settings-channels" },
      {
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );
    expect(settingsChannels.command).toBe("/usr/local/bin/node");
    expect(settingsChannels.args.slice(-3)).toEqual(["appliance", "settings-channels", "--json"]);

    const thread = buildThreadSurfaceCliCommand(
      { command: "thread", workspace: "family", threadId: "thread-1" },
      {
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );
    expect(thread.args.slice(-7)).toEqual([
      "appliance",
      "thread",
      "--workspace",
      "family",
      "--thread-id",
      "thread-1",
      "--json",
    ]);
  });

  it("builds detached thread-input cli invocations from the shared runtime entry", () => {
    const write = buildSendThreadInputCliCommand(
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        text: "hello desktop",
      },
      {
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );

    expect(write.command).toBe("/usr/local/bin/node");
    expect(write.args.slice(-8)).toEqual([
      "appliance",
      "thread-input-run",
      "--workspace",
      "/tmp/family",
      "--thread-id",
      "thread-1",
      "--text",
      "hello desktop",
    ]);
  });

  it("prefers the npm node binary when Electron builds bridge cli commands", () => {
    const fakeNodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-bridge-node-"));
    const fakeNodePath = path.join(fakeNodeRoot, "node");
    fs.writeFileSync(fakeNodePath, "");

    const settings = buildThreadSurfaceCliCommand(
      { command: "settings" },
      {
        env: {
          MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js",
          npm_node_execpath: fakeNodePath,
        } as NodeJS.ProcessEnv,
      },
    );

    const write = buildSendThreadInputCliCommand(
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        text: "hello desktop",
      },
      {
        env: {
          MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js",
          npm_node_execpath: fakeNodePath,
        } as NodeJS.ProcessEnv,
      },
    );

    try {
      expect(settings.command).toBe(fakeNodePath);
      expect(settings.args.slice(-3)).toEqual(["appliance", "settings-global", "--json"]);
      expect(write.command).toBe(fakeNodePath);
      expect(write.args.slice(-8)).toEqual([
        "appliance",
        "thread-input-run",
        "--workspace",
        "/tmp/family",
        "--thread-id",
        "thread-1",
        "--text",
        "hello desktop",
      ]);
    } finally {
      fs.rmSync(fakeNodeRoot, { recursive: true, force: true });
    }
  });
});
