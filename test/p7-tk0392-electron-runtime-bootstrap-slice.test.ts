import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createThreadSurfaceIpcWhitelist,
  installThreadSurfaceBridge,
  buildBootstrapPreloadModuleUrl,
} from "../src/electron/preload.cts";
import {
  buildElectronDaemonMenuTemplate,
  buildElectronWebPreferences,
  buildMainWindowChromeOptions,
  buildSettingsWindowChromeOptions,
  buildElectronDaemonTrayImageDataUrl,
  finalizeElectronTrayImage,
  resolveElectronDaemonStatusLabel,
  resolveElectronTrayIconPath,
  resolveElectronStartupGatePlan,
  resolvePrimaryDisplayCenteredBounds,
  applyElectronDebugSwitches,
  bindThreadUpdatePush,
  resolveElectronCliNodePath,
  buildRendererV2RouteUrl,
  resolveElectronRemoteDebugPort,
  resolveElectronRuntimePaths,
  resolveRendererV2BuildPath,
  loadElectronWindowRoute,
  revealElectronWindow,
  ensureElectronDaemonReady,
  ensureElectronGlobalConfigReady,
  openSettingsRoute,
  runCreateThread,
  runCreateWorkspace,
  runThreadSurfaceCommand,
  runSendThreadInput,
  runSetWorkspaceMemoryEnabled,
  runShowPathInFinder,
  shouldAutoStartElectronRuntime,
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

  it("prefers bundled tray png when present", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-tray-icon-"));
    const resourcesPath = path.join(tempRoot, "Resources");
    const trayIconPath = path.join(resourcesPath, "topbar-icon.png");

    try {
      fs.mkdirSync(resourcesPath, { recursive: true });
      fs.writeFileSync(
        trayIconPath,
        "fake png",
      );

      expect(resolveElectronTrayIconPath("file:///tmp/msgcode/dist/electron/main.js", resourcesPath)).toBe(trayIconPath);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("falls back to bundled tray svg and turns it into a data url", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-tray-svg-"));
    const resourcesPath = path.join(tempRoot, "Resources");
    const trayIconPath = path.join(resourcesPath, "topbar-icon.svg");

    try {
      fs.mkdirSync(resourcesPath, { recursive: true });
      fs.writeFileSync(
        trayIconPath,
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"18\" height=\"18\"><rect width=\"18\" height=\"18\" fill=\"black\"/></svg>\n",
        "utf8",
      );

      expect(resolveElectronTrayIconPath("file:///tmp/msgcode/dist/electron/main.js", resourcesPath)).toBe(trayIconPath);
      expect(buildElectronDaemonTrayImageDataUrl("file:///tmp/msgcode/dist/electron/main.js", resourcesPath)).toContain(
        "data:image/svg+xml;base64,",
      );
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("marks the resized tray image as a template image", () => {
    const calls: string[] = [];
    const resizedImage = {
      resize() {
        throw new Error("should not resize twice");
      },
      setTemplateImage(flag: boolean) {
        calls.push(`resized:setTemplateImage:${String(flag)}`);
      },
    };
    const sourceImage = {
      resize(size: { width: number; height: number }) {
        calls.push(`source:resize:${size.width}x${size.height}`);
        return resizedImage;
      },
      setTemplateImage(flag: boolean) {
        calls.push(`source:setTemplateImage:${String(flag)}`);
      },
    };

    expect(finalizeElectronTrayImage(sourceImage)).toBe(resizedImage);
    expect(calls).toEqual([
      "source:resize:18x18",
      "resized:setTemplateImage:true",
    ]);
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

  it("builds a minimal menubar daemon control menu with explicit lifecycle actions", () => {
    const template = buildElectronDaemonMenuTemplate({
      status: "error",
      detail: "providers.json 缺少 lmstudio.baseUrl",
    }, {
      openWorkbench() {},
      openSettings() {},
      restartDaemon() {},
      stopDaemon() {},
      quitShell() {},
    });

    expect(template.map((item) => item.type === "separator" ? "---" : item.label)).toEqual([
      "打开主窗口",
      "打开设置",
      "---",
      "查看状态",
      "状态：异常",
      "详情：providers.json 缺少 lmstudio.baseUrl",
      "---",
      "重启 Agata",
      "停止 Agata",
      "---",
      "退出界面",
    ]);
    expect(template[0]?.enabled).toBe(false);
    expect(template[1]?.enabled).toBeUndefined();
    expect(template[3]?.enabled).toBe(false);
  });

  it("uses daemon ready as the only condition for enabling open workbench from the menubar", () => {
    const starting = buildElectronDaemonMenuTemplate({
      status: "starting",
      detail: "正在等待 daemon ready…",
    }, {
      openWorkbench() {},
      openSettings() {},
      restartDaemon() {},
      stopDaemon() {},
      quitShell() {},
    });
    const running = buildElectronDaemonMenuTemplate({
      status: "running",
      detail: "launchd 已托管运行",
    }, {
      openWorkbench() {},
      openSettings() {},
      restartDaemon() {},
      stopDaemon() {},
      quitShell() {},
    });

    expect(starting[0]?.enabled).toBe(false);
    expect(running[0]?.enabled).toBe(true);
    expect(resolveElectronDaemonStatusLabel("starting")).toBe("启动中");
    expect(resolveElectronDaemonStatusLabel("running")).toBe("运行中");
    expect(resolveElectronDaemonStatusLabel("error")).toBe("异常");
    expect(resolveElectronDaemonStatusLabel("stopped")).toBe("已停止");
  });

  it("routes first-run users to onboarding before waiting for daemon ready", () => {
    expect(resolveElectronStartupGatePlan({ ready: false })).toEqual({
      route: "/onboarding",
      requiresDaemon: false,
      daemonState: {
        status: "stopped",
        detail: "等待 first-run 配置完成。",
      },
    });

    expect(resolveElectronStartupGatePlan({ ready: true })).toEqual({
      route: "/",
      requiresDaemon: true,
      daemonState: {
        status: "starting",
        detail: "正在等待 daemon ready…",
      },
    });
  });

  it("opens Settings in a dedicated Electron window and keeps it reusable", async () => {
    const loads: string[] = [];
    const revealCalls: string[] = [];
    const settingsWindow = {
      isDestroyed() {
        return false;
      },
      isMinimized() {
        return false;
      },
      async loadURL(url: string) {
        loads.push(url);
      },
      show() {
        revealCalls.push("show");
      },
      focus() {
        revealCalls.push("focus");
      },
    };
    let createdCount = 0;

    const result = await openSettingsRoute("file:///tmp/msgcode/dist/electron/main.js", {
      route: "/settings/channels/feishu",
    }, {
      getSettingsWindow: () => null,
      createSettingsWindow: async (route) => {
        createdCount += 1;
        await settingsWindow.loadURL(
          `file:///tmp/msgcode/dist/renderer-v2/build/index.html#${route}`,
        );
        return settingsWindow as never;
      },
    });

    expect(result).toBe(settingsWindow);
    expect(createdCount).toBe(1);
    expect(loads).toEqual([
      "file:///tmp/msgcode/dist/renderer-v2/build/index.html#/settings/channels/feishu",
    ]);
    expect(revealCalls).toEqual(["show", "focus"]);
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

  it("auto-starts electron runtime for packaged bootstrap or dev main entry only", () => {
    expect(shouldAutoStartElectronRuntime(
      {
        MSGCODE_ELECTRON_MAIN_ENTRY: "1",
      } as NodeJS.ProcessEnv,
      ["/Applications/Agata.app/Contents/MacOS/Electron"],
      {
        ...process.versions,
        electron: "35.1.0",
      },
    )).toBe(true);

    expect(shouldAutoStartElectronRuntime(
      {} as NodeJS.ProcessEnv,
      ["/Applications/Electron.app/Contents/MacOS/Electron", "/tmp/msgcode/dist/electron/main.js"],
      {
        ...process.versions,
        electron: "35.1.0",
      },
    )).toBe(true);

    expect(shouldAutoStartElectronRuntime(
      {} as NodeJS.ProcessEnv,
      [process.execPath, "/tmp/msgcode/dist/electron/bootstrap.mjs"],
      {
        ...process.versions,
        electron: "35.1.0",
      },
    )).toBe(false);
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

  it("reveals minimized Electron windows by restore/show/focus", () => {
    const calls: string[] = [];
    revealElectronWindow({
      isMinimized() {
        return true;
      },
      restore() {
        calls.push("restore");
      },
      show() {
        calls.push("show");
      },
      focus() {
        calls.push("focus");
      },
    });

    expect(calls).toEqual(["restore", "show", "focus"]);
  });

  it("reveals normal Electron windows by show/focus without restore", () => {
    const calls: string[] = [];
    revealElectronWindow({
      isMinimized() {
        return false;
      },
      restore() {
        calls.push("restore");
      },
      show() {
        calls.push("show");
      },
      focus() {
        calls.push("focus");
      },
    });

    expect(calls).toEqual(["show", "focus"]);
  });

  it("attaches ready-to-show before loadURL so windows become visible when the event fires during navigation", async () => {
    const calls: string[] = [];
    let visible = false;
    let readyToShowListener: (() => void) | null = null;

    await loadElectronWindowRoute({
      once(event, listener) {
        calls.push(`once:${event}`);
        readyToShowListener = listener;
      },
      async loadURL() {
        calls.push("loadURL");
        readyToShowListener?.();
      },
      isVisible() {
        return visible;
      },
      show() {
        visible = true;
        calls.push("show");
      },
      focus() {
        calls.push("focus");
      },
    }, "file:///tmp/msgcode/dist/renderer-v2/build/index.html#/");

    expect(calls).toEqual(["once:ready-to-show", "loadURL", "show", "focus"]);
  });

  it("reveals Electron windows after load when ready-to-show never fires", async () => {
    const calls: string[] = [];

    await loadElectronWindowRoute({
      once(event) {
        calls.push(`once:${event}`);
      },
      async loadURL() {
        calls.push("loadURL");
      },
      isVisible() {
        return false;
      },
      show() {
        calls.push("show");
      },
      focus() {
        calls.push("focus");
      },
    }, "file:///tmp/msgcode/dist/renderer-v2/build/index.html#/");

    expect(calls).toEqual(["once:ready-to-show", "loadURL", "show", "focus"]);
  });

  it("reads settings surface locally instead of shelling out through CLI", async () => {
    const result = await runThreadSurfaceCommand({ command: "settings" });
    expect(result).toHaveProperty("data.settings");
    expect(result).toHaveProperty("data.providers");
    expect(result).toHaveProperty("data.agentDefaults");
  });

  it("reads workspace-tree locally from structured config without touching runtime config.ts", async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-workspace-tree-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-workspace-tree-data-"));
    const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-workspaces-"));
    const previousConfigDir = process.env.MSGCODE_CONFIG_DIR;
    const previousDataDir = process.env.MSGCODE_DATA_DIR;

    try {
      process.env.MSGCODE_CONFIG_DIR = configDir;
      process.env.MSGCODE_DATA_DIR = dataDir;
      await ensureElectronGlobalConfigReady(process.env);

      const runtimeGlobalPath = path.join(configDir, "runtime_global.json");
      const runtimeGlobal = JSON.parse(fs.readFileSync(runtimeGlobalPath, "utf8")) as {
        workspace: { root?: string };
      };
      runtimeGlobal.workspace.root = workspaceRoot;
      fs.writeFileSync(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf8");

      const result = await runThreadSurfaceCommand({ command: "workspace-tree" }) as {
        data: { workspaceRoot: string; workspaces: unknown[] };
      };
      expect(result.data.workspaceRoot).toBe(workspaceRoot);
      expect(result.data.workspaces).toEqual([]);
    } finally {
      if (typeof previousConfigDir === "string") {
        process.env.MSGCODE_CONFIG_DIR = previousConfigDir;
      } else {
        delete process.env.MSGCODE_CONFIG_DIR;
      }
      if (typeof previousDataDir === "string") {
        process.env.MSGCODE_DATA_DIR = previousDataDir;
      } else {
        delete process.env.MSGCODE_DATA_DIR;
      }
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });

  it("reads shared and thread surfaces locally without shelling through whitelist-gated CLI", async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-shared-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-shared-data-"));
    const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-workspaces-"));
    const previousConfigDir = process.env.MSGCODE_CONFIG_DIR;
    const previousDataDir = process.env.MSGCODE_DATA_DIR;

    try {
      process.env.MSGCODE_CONFIG_DIR = configDir;
      process.env.MSGCODE_DATA_DIR = dataDir;
      await ensureElectronGlobalConfigReady(process.env);

      const runtimeGlobalPath = path.join(configDir, "runtime_global.json");
      const runtimeGlobal = JSON.parse(fs.readFileSync(runtimeGlobalPath, "utf8")) as {
        workspace: { root?: string };
      };
      runtimeGlobal.workspace.root = workspaceRoot;
      fs.writeFileSync(runtimeGlobalPath, `${JSON.stringify(runtimeGlobal, null, 2)}\n`, "utf8");

      const workspace = await runCreateWorkspace({ name: "workspace-1" }) as {
        name: string;
        path: string;
      };
      const thread = await runCreateThread({ workspacePath: workspace.path }) as {
        threadId: string;
      };

      const shared = await runThreadSurfaceCommand({
        command: "shared",
        workspace: workspace.name,
      }) as {
        data: { workspacePath: string };
      };
      expect(shared.data.workspacePath).toBe(workspace.path);

      const detail = await runThreadSurfaceCommand({
        command: "thread",
        workspace: workspace.name,
        threadId: thread.threadId,
      }) as {
        data: { thread: { threadId: string } | null };
      };
      expect(detail.data.thread?.threadId).toBe(thread.threadId);
    } finally {
      if (typeof previousConfigDir === "string") {
        process.env.MSGCODE_CONFIG_DIR = previousConfigDir;
      } else {
        delete process.env.MSGCODE_CONFIG_DIR;
      }
      if (typeof previousDataDir === "string") {
        process.env.MSGCODE_DATA_DIR = previousDataDir;
      } else {
        delete process.env.MSGCODE_DATA_DIR;
      }
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });

  it("boots electron shell imports without structured config files on disk", () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-config-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-data-"));
    const moduleUrl = pathToFileURL(path.join(process.cwd(), "src", "electron", "main.js")).toString();

    try {
      const output = execFileSync(
        process.execPath,
        [
          "-e",
          `await import(${JSON.stringify(moduleUrl)}); console.log("ok");`,
        ],
        {
          env: {
            ...process.env,
            MSGCODE_CONFIG_DIR: configDir,
            MSGCODE_DATA_DIR: dataDir,
          },
          encoding: "utf8",
        },
      );

      expect(output.trim()).toBe("ok");
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("creates structured config files before the electron shell opens settings surfaces", async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-first-run-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-first-run-data-"));

    try {
      await ensureElectronGlobalConfigReady({
        ...process.env,
        MSGCODE_CONFIG_DIR: configDir,
        MSGCODE_DATA_DIR: dataDir,
      } as NodeJS.ProcessEnv);

      expect(fs.existsSync(path.join(configDir, "providers.json"))).toBe(true);
      expect(fs.existsSync(path.join(configDir, "agent_defaults.json"))).toBe(true);
      expect(fs.existsSync(path.join(configDir, "runtime_global.json"))).toBe(true);
      const runtimeGlobal = JSON.parse(
        fs.readFileSync(path.join(configDir, "runtime_global.json"), "utf8"),
      ) as {
        transports?: { enabled?: string[] };
      };
      expect(runtimeGlobal.transports?.enabled ?? []).toEqual([]);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("keeps existing providers.json truth untouched during electron first-run bootstrap", async () => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-legacy-providers-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "msgcode-electron-legacy-providers-data-"));
    const legacyPayload = {
      version: 1,
      updatedAtMs: 0,
      providers: {
        lmstudio: {
          id: "lmstudio",
          kind: "local",
          type: "lmstudio",
          label: "LM Studio",
          enabled: true,
          connection: {
            baseUrl: "http://127.0.0.1:1234",
          },
          auth: {
            apiKey: "",
          },
          models: {},
        },
      },
    };

    try {
      fs.writeFileSync(path.join(configDir, "providers.json"), `${JSON.stringify(legacyPayload, null, 2)}\n`, "utf8");

      await ensureElectronGlobalConfigReady({
        ...process.env,
        MSGCODE_CONFIG_DIR: configDir,
        MSGCODE_DATA_DIR: dataDir,
      } as NodeJS.ProcessEnv);

      const providers = JSON.parse(
        fs.readFileSync(path.join(configDir, "providers.json"), "utf8"),
      );

      expect(providers).toEqual(legacyPayload);
    } finally {
      fs.rmSync(configDir, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("reuses the macOS daemon when launchd is already running and ready", async () => {
    const calls: string[] = [];

    await ensureElectronDaemonReady({} as NodeJS.ProcessEnv, {
      platform: "darwin",
      async readLaunchAgentRuntime() {
        calls.push("read");
        return { status: "running" };
      },
      async restartLaunchAgent() {
        calls.push("restart");
        return { status: "running" };
      },
      async ensureLaunchAgentStarted() {
        calls.push("start");
        return { status: "running" };
      },
      async readDaemonReadyState() {
        calls.push("ready");
        return { pid: 42 };
      },
      async readLastDaemonErrorLine() {
        calls.push("error");
        return null;
      },
      async sleep() {
        calls.push("sleep");
      },
    });

    expect(calls).toEqual(["read", "ready"]);
  });

  it("restarts the macOS daemon when launchd is running and backend stays unready through the grace window", async () => {
    const calls: string[] = [];
    const readyStates = [null, null, { pid: 42 }];
    let nowMs = 0;
    const originalNow = Date.now;
    Date.now = () => nowMs;

    try {
      await ensureElectronDaemonReady({} as NodeJS.ProcessEnv, {
        platform: "darwin",
        async readLaunchAgentRuntime() {
          calls.push("read");
          return { status: "running" };
        },
        async restartLaunchAgent() {
          calls.push("restart");
          return { status: "running" };
        },
        async ensureLaunchAgentStarted() {
          calls.push("start");
          return { status: "running" };
        },
        async readDaemonReadyState() {
          calls.push("ready");
          return readyStates.shift() ?? null;
        },
        async readLastDaemonErrorLine() {
          calls.push("error");
          return null;
        },
        async sleep() {
          calls.push("sleep");
          nowMs += 600;
        },
      });
    } finally {
      Date.now = originalNow;
    }

    expect(calls).toEqual([
      "read",
      "ready",
      "sleep",
      "ready",
      "sleep",
      "restart",
      "ready",
    ]);
  });

  it("starts the macOS daemon when electron shell boots and launchd is not yet running", async () => {
    const calls: string[] = [];

    await ensureElectronDaemonReady({} as NodeJS.ProcessEnv, {
      platform: "darwin",
      async readLaunchAgentRuntime() {
        calls.push("read");
        return { status: "stopped" };
      },
      async restartLaunchAgent() {
        calls.push("restart");
        return { status: "running" };
      },
      async ensureLaunchAgentStarted() {
        calls.push("start");
        return { status: "running" };
      },
      async readDaemonReadyState() {
        calls.push("ready");
        return { pid: 88 };
      },
      async readLastDaemonErrorLine() {
        calls.push("error");
        return null;
      },
    });

    expect(calls).toEqual(["read", "start", "ready"]);
  });

  it("fails loudly when electron cannot bring up the macOS daemon", async () => {
    let nowMs = 0;
    const originalNow = Date.now;
    Date.now = () => nowMs;

    try {
      await expect(ensureElectronDaemonReady({} as NodeJS.ProcessEnv, {
        platform: "darwin",
        async readLaunchAgentRuntime() {
          return { status: "running" };
        },
        async restartLaunchAgent() {
          return { status: "stopped", detail: "launchctl kickstart failed" };
        },
        async ensureLaunchAgentStarted() {
          return { status: "stopped", detail: "launchctl bootstrap failed" };
        },
        async readDaemonReadyState() {
          return null;
        },
        async sleep() {
          nowMs += 600;
        },
        readyTimeoutMs: 1,
      })).rejects.toThrow("msgcode daemon failed to restart: launchctl kickstart failed");
    } finally {
      Date.now = originalNow;
    }
  });

  it("fails loudly when launchd is running but daemon never becomes ready", async () => {
    await expect(ensureElectronDaemonReady({} as NodeJS.ProcessEnv, {
      platform: "darwin",
      async readLaunchAgentRuntime() {
        return { status: "running", detail: "running" };
      },
      async restartLaunchAgent() {
        return { status: "running" };
      },
      async ensureLaunchAgentStarted() {
        return { status: "running" };
      },
      async readDaemonReadyState() {
        return null;
      },
      async readLastDaemonErrorLine() {
        return "providers.json 缺少 lmstudio.baseUrl";
      },
      async sleep() {
        // no-op
      },
      readyTimeoutMs: 1,
    })).rejects.toThrow("msgcode daemon failed to become ready: providers.json 缺少 lmstudio.baseUrl");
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

  it("keeps the Settings window on the system titlebar instead of hiding chrome", () => {
    expect(buildSettingsWindowChromeOptions("darwin")).toEqual({
      backgroundColor: "#f3f4f6",
    });

    expect(buildSettingsWindowChromeOptions("linux")).toEqual({
      backgroundColor: "#f3f4f6",
    });
  });

  it("centers the main window on the primary display to avoid stale external-monitor coordinates", () => {
    expect(resolvePrimaryDisplayCenteredBounds(
      { x: 0, y: 25, width: 1728, height: 1117 },
      { width: 1440, height: 900 },
    )).toEqual({
      x: 144,
      y: 133,
      width: 1440,
      height: 900,
    });

    expect(resolvePrimaryDisplayCenteredBounds(
      { x: 1512, y: 0, width: 1512, height: 982 },
      { width: 1440, height: 900 },
    )).toEqual({
      x: 1548,
      y: 41,
      width: 1440,
      height: 900,
    });
  });

  it("persists user turn before starting a detached local thread-input task", async () => {
    const order: string[] = [];
    let capturedTask: (() => Promise<void>) | null = null;

    await runSendThreadInput(
      {
        workspacePath: "/tmp/family",
        threadId: "thread-1",
        text: "hello desktop",
      },
      {
        persistUserTurn: async () => {
          order.push("persist");
          return {
            workspacePath: "/tmp/family",
            threadId: "thread-1",
            threadFilePath: "/tmp/family/.msgcode/threads/2026-03-28_thread.md",
          };
        },
        continueThreadInput: async () => {
          order.push("continue");
        },
        startDetachedTask: (task) => {
          order.push("detach");
          capturedTask = task;
          return {
            once() {
              return this;
            },
            unref() {
              order.push("unref");
            },
          };
        },
      },
    );

    expect(order).toEqual(["persist", "detach", "unref"]);
    expect(capturedTask).toBeTypeOf("function");

    await capturedTask?.();

    expect(order).toEqual(["persist", "detach", "unref", "continue"]);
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
