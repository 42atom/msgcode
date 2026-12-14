import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runPatchThreadRuntime } from "../src/electron/main.js";

describe("tk0466: main composer thread arm and model switcher", () => {
  it("renders compact thread-level arm + model controls and writes through patchThreadRuntime", async () => {
    const pagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte");
    const bridgePath = path.join(process.cwd(), "src/renderer-v2/src/lib/bridge.ts");
    const source = await fs.readFile(pagePath, "utf8");
    const bridgeSource = await fs.readFile(bridgePath, "utf8");

    expect(source).toContain('t("main.arm.switch")');
    expect(source).toContain('t("main.arm.scope")');
    expect(source).toContain('t("main.model.scope")');
    expect(source).toContain('t("main.model.none")');
    expect(source).toContain("function canOpenComposerModelSwitcher()");
    expect(source).toContain("disabled={!canOpenComposerModelSwitcher()}");
    expect(source).toContain("shouldClearComposerModelAfterArmChange");
    expect(source).toContain("clearModel: true");
    expect(source).toContain("patchThreadRuntime");
    expect(source).not.toContain("patchWorkspaceCapability({");
    expect(bridgeSource).toContain("patchThreadRuntime");
  });

  it("patches only thread truth and leaves workspace config untouched", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0466-"));
    const workspacePath = path.join(tempRoot, "workspace");

    try {
      await fs.mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
      const configPath = path.join(workspacePath, ".msgcode", "config.json");
      await fs.writeFile(
        configPath,
        JSON.stringify({
          "runtime.kind": "agent",
          "runtime.lane": "local",
          "provider.local": "lmstudio",
          "model.local.text": "qwen3-coder",
        }, null, 2),
        "utf8",
      );
      await fs.writeFile(
        path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md"),
        [
          "---",
          "threadId: thread-1",
          "chatId: web:thread-1",
          "title: composer thread",
          "transport: web",
          `workspacePath: ${workspacePath}`,
          "createdAt: 2026-04-03T00:00:00.000Z",
          "runtimeKind: agent",
          "agentProvider: lmstudio",
          "model: qwen3-coder",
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

      const workspaceConfig = JSON.parse(await fs.readFile(configPath, "utf8"));
      const threadFile = await fs.readFile(path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md"), "utf8");

      expect(workspaceConfig["provider.local"]).toBe("lmstudio");
      expect(workspaceConfig["model.local.text"]).toBe("qwen3-coder");
      expect(threadFile).toContain("agentProvider: openai");
      expect(threadFile).toContain("model: gpt-4.1");
      expect(result.data.thread?.runtime).toMatchObject({
        kind: "agent",
        provider: "openai",
        model: "gpt-4.1",
      });
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
});
