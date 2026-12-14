import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runPatchGlobalSettings } from "../src/electron/main.js";
import { createThreadSurfaceIpcWhitelist } from "../src/electron/preload.js";
import {
  createThreadSurfaceBridge,
  getOpenSettingsWindowChannel,
  getPatchGlobalSettingsChannel,
} from "../src/electron/thread-surface-bridge.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-general-"));
}

describe("tk0427: renderer-v2 settings general first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("writes General fields back through the single settings.json truth", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    const result = await runPatchGlobalSettings({
      language: "zh",
      appearance: {
        theme: "dark",
        density: "compact",
      },
      notifications: {
        completionPolicy: "always",
        soundEnabled: false,
      },
      input: {
        enterToSend: false,
        longTextSendKey: "enter",
      },
      window: {
        preventSleepWhileRunning: true,
      },
    });

    const persistedPath = path.join(configDir, "settings.json");
    const persisted = JSON.parse(await fs.readFile(persistedPath, "utf8"));

    expect(result.path).toBe(persistedPath);
    expect(result.exists).toBe(true);
    expect(result.source).toBe("settings.json");
    expect(result.data.language).toBe("zh");
    expect(result.data.appearance.theme).toBe("dark");
    expect(result.data.appearance.density).toBe("compact");
    expect(result.data.notifications.completionPolicy).toBe("always");
    expect(result.data.notifications.soundEnabled).toBe(false);
    expect(result.data.input.enterToSend).toBe(false);
    expect(result.data.input.longTextSendKey).toBe("enter");
    expect(result.data.window.preventSleepWhileRunning).toBe(true);
    expect(persisted.language).toBe("zh");
    expect(persisted.appearance.theme).toBe("dark");
    expect(persisted.notifications.completionPolicy).toBe("always");
    expect(persisted.input.longTextSendKey).toBe("enter");
    expect(persisted.window.preventSleepWhileRunning).toBe(true);
  });

  it("rejects unsupported General fields loudly", async () => {
    await expect(runPatchGlobalSettings({
      language: "jp",
    } as never)).rejects.toThrow("global settings patch.language must be one of: zh, en");

    await expect(runPatchGlobalSettings({
      appearance: {
        theme: "dark",
      },
      unknown: true,
    } as never)).rejects.toThrow("Unsupported global settings patch field: unknown");

    await expect(runPatchGlobalSettings({
      notifications: {
        completionPolicy: "later",
      },
    } as never)).rejects.toThrow("notifications.completionPolicy must be one of: always, unfocused-only, off");
  });

  it("exposes the settings patch channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    });

    await expect(bridge.patchGlobalSettings({
      input: {
        enterToSend: false,
      },
    })).resolves.toEqual({ ok: true });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-patch-global-settings",
        request: {
          input: {
            enterToSend: false,
          },
        },
      },
    ]);
  });

  it("whitelists the settings patch invoke channel", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getPatchGlobalSettingsChannel(), {
      window: {
        preventSleepWhileRunning: true,
      },
    });

    expect(calls).toEqual([getPatchGlobalSettingsChannel()]);
  });

  it("whitelists the settings window invoke channel", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getOpenSettingsWindowChannel(), {
      route: "/settings",
    });

    expect(calls).toEqual([getOpenSettingsWindowChannel()]);
  });

  it("keeps the renderer-v2 settings page on the bridge side of the boundary", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('from "$lib/bridge.js"');
    expect(source).not.toContain("/config/settings");
    expect(source).not.toContain("/runtime/");
  });

  it("keeps the main window settings entry on the bridge side instead of routing directly", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain("bridge.openSettingsWindow");
    expect(source).not.toContain('href={resolve("/settings")}');
  });

  it("keeps the settings shell as a simple left-right split without an extra title bar", async () => {
    const layoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const source = await fs.readFile(layoutPath, "utf8");

    expect(source).toContain('grid h-screen grid-cols-[156px_minmax(0,1fr)]');
    expect(source).toContain('px-2 py-2');
    expect(source).toContain('w-[140px]');
    expect(source).not.toContain('href="#/"');
    expect(source).not.toContain("返回工作台");
    expect(source).not.toContain("Preferences");
    expect(source).not.toContain("renderer-v2");
  });
});
