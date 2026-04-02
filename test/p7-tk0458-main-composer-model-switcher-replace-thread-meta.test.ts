import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultRuntimeGlobalConfig,
  buildDefaultProvidersConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { runPatchWorkspaceCapability } from "../src/electron/main.js";

describe("tk0458: main composer model switcher replace thread meta", () => {
  it("replaces composer workspace/thread meta with a model switcher entry", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain("请指定聊天模型");
    expect(source).toContain("切换模型");
    expect(source).toContain("搜索模型");
    expect(source).toContain("providerLabel");
    expect(source).toContain("patchWorkspaceCapability");
    expect(source).not.toContain('{mainWindow.selectedWorkspace || "未选工作区"}');
    expect(source).not.toContain('{mainWindow.selectedThreadId || "未选线程"}');
    expect(source).not.toContain("当前 provider 还没有可切换模型。");
  });

  it("exposes the workspace capability patch bridge for main composer model switching", async () => {
    const bridgePath = path.join(process.cwd(), "src/renderer-v2/src/lib/bridge.ts");
    const preloadPath = path.join(process.cwd(), "src/electron/preload.cts");
    const surfaceBridgePath = path.join(process.cwd(), "src/electron/thread-surface-bridge.ts");

    const [bridgeSource, preloadSource, surfaceBridgeSource] = await Promise.all([
      fs.readFile(bridgePath, "utf8"),
      fs.readFile(preloadPath, "utf8"),
      fs.readFile(surfaceBridgePath, "utf8"),
    ]);

    expect(bridgeSource).toContain("patchWorkspaceCapability");
    expect(preloadSource).toContain("THREAD_PATCH_WORKSPACE_CAPABILITY_CHANNEL");
    expect(surfaceBridgeSource).toContain('return "msgcode:thread-patch-workspace-capability"');
  });

  it("reuses the existing workspace capability truth to save the selected brain model", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0458-"));
    const configDir = path.join(tempRoot, "config");
    const workspacePath = path.join(tempRoot, "alpha");
    const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
    process.env.MSGCODE_CONFIG_DIR = configDir;
    try {
      await fs.mkdir(path.join(workspacePath, ".msgcode"), { recursive: true });
      await writeProvidersConfig(buildDefaultProvidersConfig());
      await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
      await writeRuntimeGlobalConfig(buildDefaultRuntimeGlobalConfig());
      await fs.writeFile(
        path.join(workspacePath, ".msgcode", "config.json"),
        JSON.stringify({
          "runtime.kind": "agent",
          "runtime.lane": "local",
          "provider.local": "lmstudio",
        }, null, 2),
        "utf8",
      );

      const result = await runPatchWorkspaceCapability({
        workspacePath,
        capabilityId: "brain",
        model: "glm-4.6",
      });

      const config = JSON.parse(await fs.readFile(path.join(workspacePath, ".msgcode", "config.json"), "utf8"));
      expect(config["model.local.text"]).toBe("glm-4.6");
      expect(result.data.capabilities.find((item) => item.id === "brain")).toMatchObject({
        configured: true,
        model: "glm-4.6",
        source: "local",
      });
    } finally {
      process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});
