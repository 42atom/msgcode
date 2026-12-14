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
import { runPatchThreadRuntime } from "../src/electron/main.js";
import { readWorkspaceThreadDetailSurface } from "../src/runtime/workspace-thread-surface.js";

describe("tk0458: main composer model switcher replace thread meta", () => {
  it("replaces composer workspace/thread meta with a model switcher entry", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const source = await fs.readFile(pagePath, "utf8");

    expect(source).toContain('t("main.model.select")');
    expect(source).toContain('t("main.model.switch")');
    expect(source).toContain('t("main.model.search")');
    expect(source).toContain("patchThreadRuntime");
    expect(source).not.toContain('{mainWindow.selectedWorkspace || "未选工作区"}');
    expect(source).not.toContain('{mainWindow.selectedThreadId || "未选线程"}');
    expect(source).not.toContain("只改当前工作区大脑模型。");
  });

  it("exposes the thread runtime patch bridge for main composer model switching", async () => {
    const bridgePath = path.join(process.cwd(), "src/renderer-v2/src/lib/bridge.ts");
    const preloadPath = path.join(process.cwd(), "src/electron/preload.cts");
    const surfaceBridgePath = path.join(process.cwd(), "src/electron/thread-surface-bridge.ts");

    const [bridgeSource, preloadSource, surfaceBridgeSource] = await Promise.all([
      fs.readFile(bridgePath, "utf8"),
      fs.readFile(preloadPath, "utf8"),
      fs.readFile(surfaceBridgePath, "utf8"),
    ]);

    expect(bridgeSource).toContain("patchThreadRuntime");
    expect(preloadSource).toContain("THREAD_PATCH_THREAD_RUNTIME_CHANNEL");
    expect(surfaceBridgeSource).toContain('return "msgcode:thread-patch-runtime"');
  });

  it("writes the selected model into thread runtime truth instead of workspace capability", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0458-"));
    const configDir = path.join(tempRoot, "config");
    const workspacePath = path.join(tempRoot, "alpha");
    const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
    process.env.MSGCODE_CONFIG_DIR = configDir;
    try {
      await fs.mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
      await writeProvidersConfig(buildDefaultProvidersConfig());
      await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
      await writeRuntimeGlobalConfig(buildDefaultRuntimeGlobalConfig());
      await fs.writeFile(
        path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md"),
        [
          "---",
          "threadId: thread-1",
          "chatId: web:thread-1",
          "title: 主窗模型切换",
          "transport: web",
          `workspacePath: ${workspacePath}`,
          "createdAt: 2026-04-03T00:00:00.000Z",
          "runtimeKind: agent",
          "agentProvider: openai",
          "model: ",
          "desktopWritable: true",
          "---",
          "",
        ].join("\n"),
        "utf8",
      );

      const result = await runPatchThreadRuntime({
        workspacePath,
        threadId: "thread-1",
        runtime: {
          kind: "agent",
          provider: "openai",
          model: "gpt-4.1",
        },
      });

      const threadFile = await fs.readFile(path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md"), "utf8");
      const detail = await readWorkspaceThreadDetailSurface(workspacePath, "thread-1");

      expect(threadFile).toContain("agentProvider: openai");
      expect(threadFile).toContain("model: gpt-4.1");
      expect(result.data.thread?.runtime).toMatchObject({
        kind: "agent",
        provider: "openai",
        model: "gpt-4.1",
      });
      expect(detail.data.thread?.runtime).toMatchObject({
        kind: "agent",
        provider: "openai",
        model: "gpt-4.1",
      });
    } finally {
      process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});
