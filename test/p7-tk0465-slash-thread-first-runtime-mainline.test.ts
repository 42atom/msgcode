import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadWorkspaceConfig } from "../src/config/workspace.js";
import { setRoute } from "../src/routes/store.js";
import {
  handleApiCommand,
  handleBackendCommand,
  handleModelCommand,
  handleTextModelCommand,
  handleTmuxCommand,
  handleLocalCommand,
} from "../src/routes/cmd-model.js";
import { close } from "../src/runtime/thread-store.js";

const CHAT_ID = "feishu:tk0465-room";

describe("tk0465: slash thread-first runtime mainline", () => {
  let tmpRoot = "";
  let workspacePath = "";
  let routesFilePath = "";
  let fakeHome = "";

  const envBackup: Record<string, string | undefined> = {};
  const envKeys = [
    "HOME",
    "ROUTES_FILE_PATH",
    "WORKSPACE_ROOT",
    "MSGCODE_CONFIG_DIR",
  ] as const;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0465-"));
    workspacePath = path.join(tmpRoot, "workspace");
    routesFilePath = path.join(tmpRoot, "routes.json");
    fakeHome = path.join(tmpRoot, "home");

    for (const key of envKeys) {
      envBackup[key] = process.env[key];
    }

    await fs.mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
    await fs.mkdir(path.join(fakeHome, ".config", "msgcode"), { recursive: true });

    process.env.HOME = fakeHome;
    process.env.MSGCODE_CONFIG_DIR = path.join(fakeHome, ".config", "msgcode");
    process.env.ROUTES_FILE_PATH = routesFilePath;
    process.env.WORKSPACE_ROOT = tmpRoot;

    setRoute(CHAT_ID, {
      chatGuid: CHAT_ID,
      workspacePath,
      label: "tk0465",
      botType: "agent-backend",
      status: "active",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  });

  afterEach(async () => {
    close();
    for (const key of envKeys) {
      if (typeof envBackup[key] === "undefined") {
        delete process.env[key];
      } else {
        process.env[key] = envBackup[key];
      }
    }
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("writes /api, /local, /tmux and /text-model into thread truth instead of workspace config", async () => {
    const threadPath = path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md");
    const agentDefaultsPath = path.join(fakeHome, ".config", "msgcode", "agent_defaults.json");
    await fs.writeFile(
      threadPath,
      [
        "---",
        "threadId: thread-1",
        `chatId: ${CHAT_ID}`,
        "title: slash room",
        "transport: feishu",
        `workspacePath: ${workspacePath}`,
        "createdAt: 2026-04-03T00:00:00.000Z",
        "runtimeKind: agent",
        "agentProvider: lmstudio",
        "model: qwen3-coder",
        "---",
        "",
      ].join("\n"),
      "utf8",
    );

    await handleApiCommand({ chatId: CHAT_ID, args: ["deepseek"] });
    await handleTextModelCommand({ chatId: CHAT_ID, args: ["deepseek-chat"] });
    await handleTmuxCommand({ chatId: CHAT_ID, args: ["codex"] });
    await handleLocalCommand({ chatId: CHAT_ID, args: ["omlx"] });

    const threadFile = await fs.readFile(threadPath, "utf8");
    const config = await loadWorkspaceConfig(workspacePath);
    const status = await handleModelCommand({ chatId: CHAT_ID, args: ["status"] });

    expect(threadFile).toContain("runtimeKind: agent");
    expect(threadFile).toContain("agentProvider: omlx");
    expect(threadFile).toContain("model: deepseek-chat");
    expect(config["provider.api"]).toBeUndefined();
    expect(config["provider.local"]).toBeUndefined();
    expect(config["model.local.text"]).toBeUndefined();
    expect(status.message).toContain("backend: local");
    expect(status.message).toContain("local-app: omlx");
    expect(status.message).toContain("text-model: deepseek-chat");
    await expect(fs.access(agentDefaultsPath)).rejects.toThrow();
  });

  it("falls back to workspace truth only when the chat has no thread", async () => {
    const result = await handleBackendCommand({ chatId: CHAT_ID, args: ["tmux"] });
    const config = await loadWorkspaceConfig(workspacePath);

    expect(result.success).toBe(true);
    expect(config["runtime.kind"]).toBe("tmux");
    expect(config["tmux.client"]).toBe("codex");
  });

  it("throws instead of silently falling back to workspace when thread truth exists but patch fails", async () => {
    const threadPath = path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md");
    const threadsDir = path.dirname(threadPath);
    const agentDefaultsPath = path.join(fakeHome, ".config", "msgcode", "agent_defaults.json");
    await fs.writeFile(
      threadPath,
      [
        "---",
        "threadId: thread-1",
        `chatId: ${CHAT_ID}`,
        "title: slash room",
        "transport: feishu",
        `workspacePath: ${workspacePath}`,
        "createdAt: 2026-04-03T00:00:00.000Z",
        "runtimeKind: agent",
        "agentProvider: lmstudio",
        "model: qwen3-coder",
        "---",
        "",
      ].join("\n"),
      "utf8",
    );

    await fs.chmod(threadPath, 0o444);
    await fs.chmod(threadsDir, 0o555);

    try {
      await expect(handleLocalCommand({ chatId: CHAT_ID, args: ["omlx"] })).rejects.toThrow();

      const config = await loadWorkspaceConfig(workspacePath);
      const threadFile = await fs.readFile(threadPath, "utf8");

      expect(config["provider.local"]).toBeUndefined();
      expect(config["runtime.kind"]).toBeUndefined();
      expect(threadFile).toContain("agentProvider: lmstudio");
      await expect(fs.access(agentDefaultsPath)).rejects.toThrow();
    } finally {
      await fs.chmod(threadsDir, 0o755);
      await fs.chmod(threadPath, 0o644);
    }
  });
});
