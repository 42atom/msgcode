import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createThreadSurfaceIpcWhitelist,
  installThreadSurfaceBridge,
  buildBootstrapPreloadModuleUrl,
} from "../src/electron/preload.cts";
import {
  buildElectronWebPreferences,
  buildMainWindowChromeOptions,
  applyElectronDebugSwitches,
  bindThreadUpdatePush,
  resolveElectronCliNodePath,
  buildRendererV2RouteUrl,
  resolveElectronRemoteDebugPort,
  resolveElectronRuntimePaths,
  resolveRendererV2BuildPath,
  runSendThreadInput,
  runSetWorkspaceMemoryEnabled,
  runShowPathInFinder,
} from "../src/electron/main.js";
import {
  getCreateThreadChannel,
  getCreateWorkspaceChannel,
  getOpenSettingsWindowChannel,
  getPatchGlobalSettingsChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getShowPathInFinderChannel,
  getThreadSurfaceReadChannel,
  getSendThreadInputChannel,
  getThreadUpdateChannel,
} from "../src/electron/thread-surface-bridge.js";

describe("electron runtime bootstrap slice", () => {
  it("resolves preload path from main module path", () => {
    const paths = resolveElectronRuntimePaths("file:///tmp/msgcode/dist/electron/main.js");
    expect(paths.preloadPath).toBe("/tmp/msgcode/dist/electron/preload.cjs");
  });

  it("resolves renderer-v2 production build from runtime dist sibling", () => {
    const buildPath = resolveRendererV2BuildPath("file:///tmp/msgcode/dist/electron/main.js");
    expect(buildPath).toBe("/tmp/msgcode/dist/renderer-v2/build/index.html");
  });

  it("builds renderer-v2 route urls for popup windows and main windows from the same contract", () => {
    const originalDev = process.env.MSGCODE_RENDERER_V2_DEV;

    delete process.env.MSGCODE_RENDERER_V2_DEV;
    expect(buildRendererV2RouteUrl("file:///tmp/msgcode/dist/electron/main.js", "/settings")).toBe(
      "file:///tmp/msgcode/dist/renderer-v2/build/index.html#/settings",
    );

    process.env.MSGCODE_RENDERER_V2_DEV = "1";
    expect(buildRendererV2RouteUrl("file:///tmp/msgcode/dist/electron/main.js", "/settings/workspace")).toBe(
      "http://localhost:5173/#/settings/workspace",
    );

    process.env.MSGCODE_RENDERER_V2_DEV = originalDev;
  });

  it("keeps root build scripts aligned with the renderer-v2 production contract", () => {
    const packageJsonPath = path.join(process.cwd(), "package.json");
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8")) as {
      scripts?: Record<string, string>;
    };

    expect(packageJson.scripts?.["build:renderer-v2"]).toBe("npm --prefix src/renderer-v2 run build");
    expect(packageJson.scripts?.["build:runtime"]).toContain("npm run build:renderer-v2");
    expect(packageJson.scripts?.["electron:dev"]).toBe(
      "MSGCODE_ELECTRON_REMOTE_DEBUG_PORT=9222 sh -c 'npm run build:runtime && electron dist/electron/main.js'",
    );
  });

  it("only appends electron remote debugging when the env contract asks for it", () => {
    expect(resolveElectronRemoteDebugPort({})).toBeNull();
    expect(resolveElectronRemoteDebugPort({
      MSGCODE_ELECTRON_REMOTE_DEBUG_PORT: "9222",
    } as NodeJS.ProcessEnv)).toBe("9222");

    const appended: Array<{ name: string; value?: string }> = [];
    applyElectronDebugSwitches({
      commandLine: {
        appendSwitch(name, value) {
          appended.push({ name, value });
        },
      },
    }, {
      MSGCODE_ELECTRON_REMOTE_DEBUG_PORT: "9222",
    } as NodeJS.ProcessEnv);

    expect(appended).toEqual([
      { name: "remote-debugging-port", value: "9222" },
    ]);
  });

  it("prefers bundled or npm-provided node binaries for Electron CLI bridges", () => {
    const fakeNodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-npm-node-"));
    const fakeNodePath = path.join(fakeNodeRoot, "node");
    fs.writeFileSync(fakeNodePath, "");

    expect(resolveElectronCliNodePath({
      env: {
        npm_node_execpath: fakeNodePath,
      } as NodeJS.ProcessEnv,
      execPath: "/Applications/Electron.app/Contents/MacOS/Electron",
      isElectron: true,
    })).toBe(fakeNodePath);

    const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-node-"));
    const bundledNodePath = path.join(runtimeRoot, "node", "bin", "node");
    fs.mkdirSync(path.dirname(bundledNodePath), { recursive: true });
    fs.writeFileSync(bundledNodePath, "");

    try {
      expect(resolveElectronCliNodePath({
        env: {
          MSGCODE_RUNTIME_ROOT: runtimeRoot,
        } as NodeJS.ProcessEnv,
        execPath: "/Applications/Electron.app/Contents/MacOS/Electron",
        isElectron: true,
      })).toBe(bundledNodePath);
    } finally {
      fs.rmSync(fakeNodeRoot, { recursive: true, force: true });
      fs.rmSync(runtimeRoot, { recursive: true, force: true });
    }
  });

  it("fails loudly when Electron CLI bridges have no node contract", () => {
    expect(() => resolveElectronCliNodePath({
      env: {} as NodeJS.ProcessEnv,
      execPath: "/Applications/Electron.app/Contents/MacOS/Electron",
      isElectron: true,
    })).toThrow(
      "Electron runtime requires a Node binary for CLI commands",
    );
  });

  it("exposes the thread-surface bridge before the preload module settles", async () => {
    const exposed: Array<{ name: string; api: unknown }> = [];
    const invoked: Array<{ channel: string; request: unknown }> = [];

    installThreadSurfaceBridge({
      contextBridge: {
        exposeInMainWorld(name, api) {
          exposed.push({ name, api });
        },
      },
      ipcRenderer: {
        invoke(channel, request) {
          invoked.push({ channel, request });
          return Promise.resolve({ ok: true });
        },
        on() {},
        off() {},
      },
    });

    expect(exposed).toHaveLength(1);
    expect(exposed[0]?.name).toBe("msgcodeThreadSurface");

    const bridgeApi = exposed[0]?.api as {
      runCommand(request: unknown): Promise<unknown>;
    };
    await bridgeApi.runCommand({ command: "workspace-tree" });

    expect(invoked).toEqual([
      {
        channel: getThreadSurfaceReadChannel(),
        request: { command: "workspace-tree" },
      },
    ]);
  });

  it("builds a sandbox-safe preload bootstrap url without node path helpers", () => {
    expect(buildBootstrapPreloadModuleUrl("/tmp/msgcode/dist/electron")).toBe(
      "file:///tmp/msgcode/dist/electron/preload.js",
    );
    expect(buildBootstrapPreloadModuleUrl("C:\\msgcode\\dist\\electron")).toBe(
      "file:///C:/msgcode/dist/electron/preload.js",
    );
  });

  it("keeps electron window preload preferences explicit and sandbox-safe for the bridge", () => {
    expect(buildElectronWebPreferences("/tmp/msgcode/dist/electron/preload.cjs")).toEqual({
      preload: "/tmp/msgcode/dist/electron/preload.cjs",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    });
  });

  it("uses macOS hiddenInset chrome for the main workbench window", () => {
    expect(buildMainWindowChromeOptions("darwin")).toEqual({
      backgroundColor: "#f3f4f6",
      titleBarStyle: "hiddenInset",
    });

    expect(buildMainWindowChromeOptions("linux")).toEqual({
      backgroundColor: "#f3f4f6",
    });
  });

  it("persists user turn before spawning a detached thread-input child", async () => {
    const order: string[] = [];
    const spawned: Array<{
      command: string;
      args: string[];
      options: {
        cwd: string;
        env: NodeJS.ProcessEnv;
        stdio: "ignore";
        detached: true;
      };
    }> = [];

    await runSendThreadInput(
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        text: "hello desktop",
      },
      {
        persistUserTurn: async () => {
          order.push("persist");
        },
        spawnChild: (command, args, options) => {
          order.push("spawn");
          spawned.push({ command, args, options });
          return {
            unref() {
              order.push("unref");
            },
          };
        },
        env: { MSGCODE_CLI_ENTRY: "/tmp/msgcode/dist/cli.js" },
        nodePath: "/usr/local/bin/node",
      },
    );

    expect(order).toEqual(["persist", "spawn", "unref"]);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.command).toBe("/usr/local/bin/node");
    expect(spawned[0]?.args.slice(-8)).toEqual([
      "appliance",
      "thread-input-run",
      "--workspace",
      "/tmp/family",
      "--thread-id",
      "thread-1",
      "--text",
      "hello desktop",
    ]);
    expect(spawned[0]?.options.detached).toBe(true);
    expect(spawned[0]?.options.stdio).toBe("ignore");
  });

  it("pushes thread updates from thread file changes before child close", () => {
    const listeners = new Map<string, () => void>();
    const events: Array<{ workspacePath: string; threadId: string }> = [];
    let closed = false;
    let watchListener: ((eventType: string) => void) | undefined;

    bindThreadUpdatePush(
      {
        unref() {},
        once(event, listener) {
          listeners.set(event, listener as () => void);
          return this;
        },
      },
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        threadFilePath: "/tmp/family/.msgcode/threads/2026-03-28_thread.md",
      },
      {
        notify(payload) {
          events.push(payload);
        },
        watchFile(_filePath, listener) {
          watchListener = listener;
          return {
            close() {
              closed = true;
            },
          };
        },
      },
    );

    watchListener?.("change");
    listeners.get("close")?.();

    expect(events).toEqual([
      { workspacePath: "/tmp/family", threadId: "thread-1" },
      { workspacePath: "/tmp/family", threadId: "thread-1" },
    ]);
    expect(closed).toBe(true);
  });

  it("falls back to close notify when thread file watching cannot start", () => {
    const listeners = new Map<string, () => void>();
    const events: Array<{ workspacePath: string; threadId: string }> = [];

    bindThreadUpdatePush(
      {
        unref() {},
        once(event, listener) {
          listeners.set(event, listener as () => void);
          return this;
        },
      },
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        threadFilePath: "/tmp/family/.msgcode/threads/2026-03-28_thread.md",
      },
      {
        notify(payload) {
          events.push(payload);
        },
        watchFile() {
          throw new Error("watch failed");
        },
      },
    );

    listeners.get("close")?.();

    expect(events).toEqual([{ workspacePath: "/tmp/family", threadId: "thread-1" }]);
  });

  it("whitelists preload ipc channels for the thread surface bridge", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(`invoke:${channel}`);
        return null;
      },
      on(channel: string) {
        calls.push(`on:${channel}`);
      },
      off(channel: string) {
        calls.push(`off:${channel}`);
      },
    });

    await whitelist.invoke(getThreadSurfaceReadChannel(), {});
    await whitelist.invoke(getSendThreadInputChannel(), {});
    await whitelist.invoke(getShowPathInFinderChannel(), {});
    await whitelist.invoke(getOpenSettingsWindowChannel(), {});
    await whitelist.invoke(getSetWorkspaceMemoryEnabledChannel(), {});
    await whitelist.invoke(getPatchGlobalSettingsChannel(), {});
    await whitelist.invoke(getCreateWorkspaceChannel(), {});
    await whitelist.invoke(getCreateThreadChannel(), {});
    whitelist.on(getThreadUpdateChannel(), () => {});
    whitelist.off(getThreadUpdateChannel(), () => {});

    await expect(whitelist.invoke("msgcode:anything-else", {})).rejects.toThrow(
      "Thread surface preload rejected invoke channel",
    );
    expect(() => whitelist.on("msgcode:anything-else", () => {})).toThrow(
      "Thread surface preload rejected subscribe channel",
    );
    expect(() => whitelist.off("msgcode:anything-else", () => {})).toThrow(
      "Thread surface preload rejected unsubscribe channel",
    );
    expect(calls).toEqual([
      `invoke:${getThreadSurfaceReadChannel()}`,
      `invoke:${getSendThreadInputChannel()}`,
      `invoke:${getShowPathInFinderChannel()}`,
      `invoke:${getOpenSettingsWindowChannel()}`,
      `invoke:${getSetWorkspaceMemoryEnabledChannel()}`,
      `invoke:${getPatchGlobalSettingsChannel()}`,
      `invoke:${getCreateWorkspaceChannel()}`,
      `invoke:${getCreateThreadChannel()}`,
      `on:${getThreadUpdateChannel()}`,
      `off:${getThreadUpdateChannel()}`,
    ]);
  });

  it("updates workspace memory through injected config deps", async () => {
    const writes: Array<{ workspacePath: string; enabled: boolean }> = [];

    await runSetWorkspaceMemoryEnabled(
      {
        workspacePath: "/tmp/family",
        enabled: false,
      },
      {
        saveConfig(workspacePath, config) {
          writes.push({
            workspacePath,
            enabled: config["memory.inject.enabled"],
          });
          return Promise.resolve();
        },
      },
    );

    expect(writes).toEqual([{ workspacePath: "/tmp/family", enabled: false }]);
  });

  it("reveals an existing path in Finder through injected deps", async () => {
    const revealed: string[] = [];

    await runShowPathInFinder(
      {
        path: "/Users/admin/GitProjects/msgcode",
      },
      {
        reveal(targetPath) {
          revealed.push(targetPath);
        },
      },
    );

    expect(revealed).toEqual(["/Users/admin/GitProjects/msgcode"]);
  });
});
