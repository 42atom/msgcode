import { afterEach, describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createThreadSurfaceIpcWhitelist } from "../src/electron/preload.js";
import {
  createThreadSurfaceBridge,
  getPatchSettingsChannelsFeishuBindingChannel,
  getPatchSettingsChannelsFeishuChannel,
} from "../src/electron/thread-surface-bridge.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { readSettingsChannelsSurface } from "../src/runtime/settings-channels-surface.js";

const execFileAsync = promisify(execFile);

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-channels-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0442=${Date.now()}-${Math.random()}`);
}

describe("tk0442: renderer-v2 settings channels feishu first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalRoutesFilePath = process.env.ROUTES_FILE_PATH;
  const originalWorkspaceRoot = process.env.WORKSPACE_ROOT;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.env.ROUTES_FILE_PATH = originalRoutesFilePath;
    process.env.WORKSPACE_ROOT = originalWorkspaceRoot;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("reads runtime_global.json and routes.json into a single Feishu settings surface without merging truths", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const configDir = path.join(root, "config");
    const workspaceRoot = path.join(root, "workspaces");
    const routesFilePath = path.join(root, "routes.json");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = routesFilePath;
    process.env.WORKSPACE_ROOT = workspaceRoot;

    await fs.mkdir(path.join(workspaceRoot, "alpha"), { recursive: true });
    await fs.mkdir(path.join(workspaceRoot, "beta"), { recursive: true });

    const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      workspace: {
        ...runtimeGlobal.workspace,
        root: workspaceRoot,
      },
      transports: {
        ...runtimeGlobal.transports,
        enabled: ["feishu"],
        feishu: {
          ...runtimeGlobal.transports.feishu,
          appId: "cli_a1",
          appSecret: "cli_s1",
          encryptKey: "enc_k1",
        },
      },
    });

    const { createRoute } = await import("../src/routes/store.js");
    createRoute("feishu:oc_alpha", "alpha", { botType: "agent-backend" });
    createRoute("telegram:chat_beta", "beta", { botType: "agent-backend" });

    const { data } = await readSettingsChannelsSurface();

    expect(data.runtimeGlobal.path).toBe(path.join(configDir, "runtime_global.json"));
    expect(data.routes.path).toBe(routesFilePath);
    expect(data.feishu.enabled).toBe(true);
    expect(data.feishu.appId).toBe("cli_a1");
    expect(data.feishu.appSecret).toBe("cli_s1");
    expect(data.feishu.encryptKey).toBe("enc_k1");
    expect(data.feishu.status).toBe("ready");
    expect(data.feishu.bindings).toHaveLength(1);
    expect(data.feishu.bindings[0]?.chatGuid).toBe("feishu:oc_alpha");
    expect(data.feishu.bindings[0]?.channel).toBe("feishu");
    expect(data.feishu.bindings[0]?.externalChatId).toBe("oc_alpha");
    expect(data.feishu.bindings[0]?.workspacePath).toBe(path.join(workspaceRoot, "alpha"));
    expect(data.workspaces.map((workspace) => workspace.label)).toEqual(["alpha", "beta"]);
  });

  it("legacy Feishu route alias 应在 settings channels 读面显示规范化 externalChatId", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const configDir = path.join(root, "config");
    const workspaceRoot = path.join(root, "workspaces");
    const routesFilePath = path.join(root, "routes.json");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = routesFilePath;
    process.env.WORKSPACE_ROOT = workspaceRoot;

    await fs.mkdir(path.join(workspaceRoot, "alpha"), { recursive: true });

    const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      workspace: {
        ...runtimeGlobal.workspace,
        root: workspaceRoot,
      },
      transports: {
        ...runtimeGlobal.transports,
        enabled: ["feishu"],
        feishu: {
          ...runtimeGlobal.transports.feishu,
          appId: "cli_legacy_app",
          appSecret: "cli_legacy_secret",
        },
      },
    });

    await fs.writeFile(routesFilePath, JSON.stringify({
      version: 1,
      routes: {
        "feishu:oc_old": {
          chatGuid: "feishu:oc_old",
          chatId: "feishu:oc_old",
          workspacePath: path.join(workspaceRoot, "alpha"),
          botType: "agent-backend",
          status: "active",
          createdAt: "2026-01-29T00:00:00.000Z",
          updatedAt: "2026-01-29T00:00:00.000Z",
        },
      },
    }, null, 2));

    const { data } = await readSettingsChannelsSurface();

    expect(data.feishu.bindings).toHaveLength(1);
    expect(data.feishu.bindings[0]?.channel).toBe("feishu");
    expect(data.feishu.bindings[0]?.chatGuid).toBe("feishu:oc_old");
    expect(data.feishu.bindings[0]?.externalChatId).toBe("oc_old");
    expect(data.feishu.bindings[0]?.chatId).toBe("oc_old");
  });

  it("appliance settings-channels 应通过同一读面返回 Feishu 配置与绑定真相", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const configDir = path.join(root, "config");
    const workspaceRoot = path.join(root, "workspaces");
    const routesFilePath = path.join(root, "routes.json");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = routesFilePath;
    process.env.WORKSPACE_ROOT = workspaceRoot;

    await fs.mkdir(path.join(workspaceRoot, "alpha"), { recursive: true });

    const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      workspace: {
        ...runtimeGlobal.workspace,
        root: workspaceRoot,
      },
      transports: {
        ...runtimeGlobal.transports,
        enabled: ["feishu"],
        feishu: {
          ...runtimeGlobal.transports.feishu,
          appId: "cli_channels_app",
          appSecret: "cli_channels_secret",
        },
      },
    });

    const { createRoute } = await import("../src/routes/store.js");
    createRoute("feishu:oc_channels_alpha", "alpha", { botType: "agent-backend" });

    const { stdout } = await execFileAsync("node", [
      "--import",
      "tsx",
      "/Users/admin/GitProjects/msgcode/src/cli.ts",
      "appliance",
      "settings-channels",
      "--json",
    ], {
      cwd: "/Users/admin/GitProjects/msgcode",
      env: {
        ...process.env,
        MSGCODE_CONFIG_DIR: configDir,
        ROUTES_FILE_PATH: routesFilePath,
        WORKSPACE_ROOT: workspaceRoot,
      },
    });

    const payload = JSON.parse(stdout);
    expect(payload.command).toBe("msgcode appliance settings-channels");
    expect(payload.exitCode).toBe(0);
    expect(payload.data.runtimeGlobal.path).toBe(path.join(configDir, "runtime_global.json"));
    expect(payload.data.routes.path).toBe(routesFilePath);
    expect(payload.data.feishu.appId).toBe("cli_channels_app");
    expect(payload.data.feishu.appSecret).toBe("cli_channels_secret");
    expect(payload.data.feishu.bindings).toHaveLength(1);
    expect(payload.data.feishu.bindings[0]?.chatGuid).toBe("feishu:oc_channels_alpha");
    expect(payload.data.feishu.bindings[0]?.channel).toBe("feishu");
    expect(payload.data.feishu.bindings[0]?.externalChatId).toBe("oc_channels_alpha");
  });

  it("writes Feishu access config back to runtime_global.json only", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    const { runPatchSettingsChannelsFeishu } = await loadElectronMain();
    const result = await runPatchSettingsChannelsFeishu({
      enabled: true,
      appId: "cli_live_app",
      appSecret: "cli_live_secret",
      encryptKey: "enc_live_key",
    });

    const persisted = JSON.parse(await fs.readFile(path.join(configDir, "runtime_global.json"), "utf8"));

    expect(result.runtimeGlobal.path).toBe(path.join(configDir, "runtime_global.json"));
    expect(result.runtimeGlobal.source).toBe("runtime_global.json");
    expect(persisted.transports.enabled).toContain("feishu");
    expect(persisted.transports.feishu.appId).toBe("cli_live_app");
    expect(persisted.transports.feishu.appSecret).toBe("cli_live_secret");
    expect(persisted.transports.feishu.encryptKey).toBe("enc_live_key");
    await expect(fs.access(path.join(configDir, "routes.json"))).rejects.toThrow();
  });

  it("binds, rebinds and unbinds Feishu routes through routes.json", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);

    const workspaceRoot = path.join(root, "workspaces");
    const routesFilePath = path.join(root, "routes.json");
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = routesFilePath;
    await fs.mkdir(path.join(workspaceRoot, "alpha"), { recursive: true });
    await fs.mkdir(path.join(workspaceRoot, "beta"), { recursive: true });

    const runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    await writeRuntimeGlobalConfig({
      ...runtimeGlobal,
      workspace: {
        ...runtimeGlobal.workspace,
        root: workspaceRoot,
      },
    });

    const { runPatchSettingsChannelsFeishuBinding } = await loadElectronMain();

    await runPatchSettingsChannelsFeishuBinding({
      chatGuid: "feishu:oc_bind_alpha",
      workspacePath: path.join(workspaceRoot, "alpha"),
      status: "active",
    });

    let persisted = JSON.parse(await fs.readFile(routesFilePath, "utf8"));
    expect(persisted.routes["feishu:oc_bind_alpha"].channel).toBe("feishu");
    expect(persisted.routes["feishu:oc_bind_alpha"].externalChatId).toBe("oc_bind_alpha");
    expect(persisted.routes["feishu:oc_bind_alpha"].workspacePath).toBe(path.join(workspaceRoot, "alpha"));
    expect(persisted.routes["feishu:oc_bind_alpha"].status).toBe("active");
    expect(persisted.routes["feishu:oc_bind_alpha"].botType).toBe("agent-backend");

    await runPatchSettingsChannelsFeishuBinding({
      chatGuid: "feishu:oc_bind_alpha",
      workspacePath: path.join(workspaceRoot, "beta"),
      status: "paused",
    });

    persisted = JSON.parse(await fs.readFile(routesFilePath, "utf8"));
    expect(persisted.routes["feishu:oc_bind_alpha"].workspacePath).toBe(path.join(workspaceRoot, "beta"));
    expect(persisted.routes["feishu:oc_bind_alpha"].status).toBe("paused");

    await runPatchSettingsChannelsFeishuBinding({
      chatGuid: "feishu:oc_bind_alpha",
      unbind: true,
    });

    persisted = JSON.parse(await fs.readFile(routesFilePath, "utf8"));
    expect(persisted.routes["feishu:oc_bind_alpha"]).toBeUndefined();
  });

  it("exposes the Feishu channels patch channels through bridge and preload whitelist", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    });

    await bridge.patchSettingsChannelsFeishu({
      enabled: true,
      appId: "cli_test",
    });
    await bridge.patchSettingsChannelsFeishuBinding({
      chatGuid: "feishu:oc_test",
      workspacePath: "/tmp/workspace-alpha",
      status: "active",
    });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-patch-settings-channels-feishu",
        request: {
          enabled: true,
          appId: "cli_test",
        },
      },
      {
        channel: "msgcode:thread-patch-settings-channels-feishu-binding",
        request: {
          chatGuid: "feishu:oc_test",
          workspacePath: "/tmp/workspace-alpha",
          status: "active",
        },
      },
    ]);

    const whitelistCalls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        whitelistCalls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getPatchSettingsChannelsFeishuChannel(), {});
    await whitelist.invoke(getPatchSettingsChannelsFeishuBindingChannel(), {});
    expect(whitelistCalls).toEqual([
      getPatchSettingsChannelsFeishuChannel(),
      getPatchSettingsChannelsFeishuBindingChannel(),
    ]);
  });

  it("adds Channels to settings nav and keeps Telegram/Discord as placeholders", async () => {
    const settingsLayoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const channelsLayoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/channels/+layout.svelte");
    const feishuPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/channels/feishu/+page.svelte");
    const telegramPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/channels/telegram/+page.svelte");
    const discordPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/channels/discord/+page.svelte");

    const [settingsLayout, channelsLayout, feishuPage, telegramPage, discordPage] = await Promise.all([
      fs.readFile(settingsLayoutPath, "utf8"),
      fs.readFile(channelsLayoutPath, "utf8"),
      fs.readFile(feishuPagePath, "utf8"),
      fs.readFile(telegramPagePath, "utf8"),
      fs.readFile(discordPagePath, "utf8"),
    ]);

    expect(settingsLayout).toContain('label: "Channels"');
    expect(settingsLayout).toContain('routeId: "/settings/channels/feishu"');
    expect(channelsLayout).toContain("Feishu");
    expect(channelsLayout).toContain("Telegram");
    expect(channelsLayout).toContain("Discord");
    expect(channelsLayout).toContain("占位");
    expect(channelsLayout).toContain('data-surface="settings-channels-tabs"');
    expect(channelsLayout).toContain('data-pane="channels-tabs"');
    expect(feishuPage).toContain('data-pane="feishu-access"');
    expect(feishuPage).toContain('data-pane="feishu-bindings"');
    expect(feishuPage).toContain('data-pane="feishu-binding-create"');
    expect(feishuPage).toContain('data-pane="feishu-binding-list"');
    expect(feishuPage).toContain('data-pane="feishu-guide"');
    expect(feishuPage).toContain("新增绑定");
    expect(feishuPage).toContain("配置指南");
    expect(feishuPage).not.toContain("transports.enabled");
    expect(feishuPage).toContain("bridge.patchSettingsChannelsFeishu");
    expect(feishuPage).toContain("bridge.patchSettingsChannelsFeishuBinding");
    expect(telegramPage).toContain("当前仅占位");
    expect(discordPage).toContain("当前仅占位");
  });
});
