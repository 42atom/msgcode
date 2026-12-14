import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createThreadSurfaceIpcWhitelist } from "../src/electron/preload.js";
import { runPatchRuntimeGlobalWorkspace } from "../src/electron/main.js";
import {
  createThreadSurfaceBridge,
  getPatchRuntimeGlobalWorkspaceChannel,
} from "../src/electron/thread-surface-bridge.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { ensureGlobalFirstRun, readFirstRunReadyState } from "../src/runtime/first-run-init.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0436-"));
}

describe("tk0436: renderer-v2 first-run onboarding mainline", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.env.MSGCODE_ENV_BOOTSTRAPPED = originalBootstrapped;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("keeps first-run not ready when current truths are missing or structurally broken", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    await ensureGlobalFirstRun({ configDir });

    let state = readFirstRunReadyState(process.env);
    expect(state.ready).toBe(false);
    expect(state.reasons).toContain("runtime_global.json 缺少 workspace.root");

    const badAgentDefaultsPath = path.join(configDir, "agent_defaults.json");
    const badAgentDefaults = {
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "local",
      capabilities: [],
    };
    await fs.writeFile(badAgentDefaultsPath, `${JSON.stringify(badAgentDefaults, null, 2)}\n`, "utf8");

    state = readFirstRunReadyState(process.env);
    expect(state.ready).toBe(false);
    expect(state.reasons.some((reason) => reason.includes("agent_defaults.json.capabilities 必须是对象"))).toBe(true);
  });

  it("turns ready only after workspace root and a usable provider runtime are both explicit", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    await writeProvidersConfig(buildDefaultProvidersConfig(), process.env);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "local",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        local: {
          provider: "lmstudio",
        },
      },
    }, process.env);
    await writeRuntimeGlobalConfig({
      ...buildDefaultRuntimeGlobalConfig(),
      workspace: {
        root: path.join(root, "msgcode_works"),
        defaultDir: "default",
      },
    }, process.env);

    const state = readFirstRunReadyState(process.env);
    expect(state.ready).toBe(true);
    expect(state.workspaceRoot).toBe(path.join(root, "msgcode_works"));
    expect(state.activeLane).toBe("local");
    expect(state.providerId).toBe("lmstudio");
  });

  it("repairs runtime_global workspace root through the single patch channel", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;

    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, "runtime_global.json"), "{ bad json\n", "utf8");

    const result = await runPatchRuntimeGlobalWorkspace({
      workspaceRoot: path.join(root, "msgcode_works"),
    });
    const persisted = JSON.parse(await fs.readFile(path.join(configDir, "runtime_global.json"), "utf8"));

    expect(result.source).toBe("runtime_global.json");
    expect(result.data.workspace.root).toBe(path.join(root, "msgcode_works"));
    expect(persisted.workspace.root).toBe(path.join(root, "msgcode_works"));
    expect(persisted.workspace.defaultDir).toBe("default");
  });

  it("exposes the runtime_global workspace patch on the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    });

    await expect(bridge.patchRuntimeGlobalWorkspace({
      workspaceRoot: "/tmp/msgcode_works",
    })).resolves.toEqual({ ok: true });

    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push({ channel, request: null });
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getPatchRuntimeGlobalWorkspaceChannel(), {
      workspaceRoot: "/tmp/msgcode_works",
    });

    expect(calls[0]).toEqual({
      channel: "msgcode:thread-patch-runtime-global-workspace",
      request: {
        workspaceRoot: "/tmp/msgcode_works",
      },
    });
    expect(calls[1]?.channel).toBe(getPatchRuntimeGlobalWorkspaceChannel());
  });

  it("keeps the onboarding page on the bridge side while reusing the existing provider editor", async () => {
    const source = await fs.readFile(
      path.join(process.cwd(), "src/renderer-v2/src/routes/onboarding/+page.svelte"),
      "utf8",
    );

    expect(source).toContain("SettingsProvidersEditor");
    expect(source).toContain("bridge.patchRuntimeGlobalWorkspace");
    expect(source).toContain("bridge.patchSettingsProviders");
    expect(source).toContain("bridge.probeSettingsProvider");
    expect(source).toContain("bridge.createWorkspace");
    expect(source).not.toContain("/config/user-config");
    expect(source).not.toContain("/runtime/");
  });
});
