import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  resolveWritableThreadTarget,
  runThreadInputProcess,
  sendThreadInput,
  setThreadInputDispatcherForTest,
} from "../src/runtime/thread-input.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  buildDefaultRuntimeGlobalConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { appendAssistantTurn, resetThread } from "../src/runtime/thread-store.js";
import { readWorkspaceThreadDetailSurface } from "../src/runtime/workspace-thread-surface.js";

async function makeTempWorkspace(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-send-thread-input-"));
  const workspacePath = path.join(root, "family");
  const threadsDir = path.join(workspacePath, ".msgcode", "threads");
  await fs.mkdir(threadsDir, { recursive: true });
  await fs.writeFile(
    path.join(threadsDir, "2026-03-19_web-main.md"),
    [
      "---",
      "threadId: thread-web",
      "chatId: web:family-main",
      "title: 家庭网页线程",
      "transport: web",
      "---",
      "",
      "## Turn 1 - 2026-03-19T02:10:00.000Z",
      "",
      "### User",
      "今天为什么没有提醒我",
      "",
      "### Assistant",
      "我去查一下今天的定时任务情况。",
      "",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    path.join(threadsDir, "2026-03-20_feishu-main.md"),
    [
      "---",
      "threadId: thread-feishu",
      "chatId: feishu:oc_family",
      "title: 接娃主线",
      "transport: feishu",
      "---",
      "",
      "## Turn 1 - 2026-03-20T05:41:18.204Z",
      "",
      "### User",
      "我在门口准备好了",
      "",
      "### Assistant",
      "好的，去接小孩路上注意安全。",
      "",
    ].join("\n"),
    "utf8",
  );
  return workspacePath;
}

async function makeTempUserConfigDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-send-thread-config-"));
}

describe("sendThreadInput contract", () => {
  const workspaces: string[] = [];
  const configDirs: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    setThreadInputDispatcherForTest(null);
    await resetThread("web:family-main");
    await resetThread("feishu:oc_family");
    await Promise.all(workspaces.splice(0).map((workspacePath) => fs.rm(path.dirname(workspacePath), { recursive: true, force: true })));
    await Promise.all(configDirs.splice(0).map((configDir) => fs.rm(configDir, { recursive: true, force: true })));
    if (typeof originalConfigDir === "undefined") {
      delete process.env.MSGCODE_CONFIG_DIR;
    } else {
      process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    }
  });

  it("resolves a writable web thread target", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    const target = await resolveWritableThreadTarget(workspacePath, "thread-web");
    expect(target.threadId).toBe("thread-web");
    expect(target.chatId).toBe("web:family-main");
    expect(target.writable).toBe(true);
  });

  it("rejects readonly thread sources before runtime send", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    await expect(resolveWritableThreadTarget(workspacePath, "thread-feishu")).rejects.toThrow(
      "sendThreadInput rejects readonly thread source: feishu",
    );
    await expect(
      sendThreadInput({
        workspacePath,
        threadId: "thread-feishu",
        text: "hello",
      }),
    ).rejects.toThrow("sendThreadInput rejects readonly thread source: feishu");
  });

  it("rejects empty composer text before dispatch", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    await expect(
      sendThreadInput({
        workspacePath,
        threadId: "thread-web",
        text: "   ",
      }),
    ).rejects.toThrow("sendThreadInput requires non-empty text");
  });

  it("returns after persisting the user turn instead of waiting for background completion", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    let releaseDispatcher: (() => void) | undefined;
    const dispatcherBlocked = new Promise<void>((resolve) => {
      releaseDispatcher = resolve;
    });
    setThreadInputDispatcherForTest(async () => {
      await dispatcherBlocked;
      return {
        success: true,
        response: "后台已继续处理",
      };
    });

    const result = await Promise.race([
      sendThreadInput({
        workspacePath,
        threadId: "thread-web",
        text: "桌面端先把我的输入落下来",
      }).then(() => "done"),
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 50)),
    ]);

    expect(result).toBe("done");

    const detail = await readWorkspaceThreadDetailSurface(workspacePath, "thread-web");
    expect(detail.found).toBe(true);
    expect(detail.readable).toBe(true);
    const latestMessage = detail.data.thread?.messages.at(-1);
    expect(latestMessage?.user).toBe("桌面端先把我的输入落下来");
    expect(latestMessage?.assistant).toBe("");

    releaseDispatcher?.();
  });

  it("runs agent work in a follow-up process without appending duplicate user turns", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    setThreadInputDispatcherForTest(async (params) => {
      await appendAssistantTurn(params.target.chatId, "桌面端后台回复");
      return {
        success: true,
        response: "桌面端后台回复",
      };
    });

    await sendThreadInput({
      workspacePath,
      threadId: "thread-web",
      text: "桌面端先落 user",
    });

    await runThreadInputProcess({
      workspacePath,
      threadId: "thread-web",
      text: "桌面端先落 user",
    });

    const detail = await readWorkspaceThreadDetailSurface(workspacePath, "thread-web");
    const messages = detail.data.thread?.messages ?? [];
    const matchingUsers = messages.filter((entry) => entry.user === "桌面端先落 user");
    const matchingAssistants = messages.filter((entry) => entry.assistant === "桌面端后台回复");

    expect(matchingUsers).toHaveLength(1);
    expect(matchingAssistants).toHaveLength(1);
  });

  it("desktop local thread input should use direct chat without sending tools[]", async () => {
    const workspacePath = await makeTempWorkspace();
    workspaces.push(workspacePath);

    const configDir = await makeTempUserConfigDir();
    configDirs.push(configDir);
    process.env.MSGCODE_CONFIG_DIR = configDir;

    const providers = buildDefaultProvidersConfig();
    providers.providers.lmstudio.enabled = true;
    providers.providers.lmstudio.fallbackTextModel = "glm-4.7-flash-mlx";
    await writeProvidersConfig(providers);

    const agentDefaults = buildDefaultAgentDefaultsConfig();
    agentDefaults.activeLane = "local";
    agentDefaults.defaults.local.provider = "lmstudio";
    await writeAgentDefaultsConfig(agentDefaults);
    await writeRuntimeGlobalConfig(buildDefaultRuntimeGlobalConfig());

    const originalFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> = {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = typeof init?.body === "string" ? JSON.parse(init.body) : {};
      return new Response(JSON.stringify({
        choices: [{
          message: {
            role: "assistant",
            content: "桌面本地直聊已回应",
          },
        }],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      await sendThreadInput({
        workspacePath,
        threadId: "thread-web",
        text: "桌面直聊 ping",
      });

      await runThreadInputProcess({
        workspacePath,
        threadId: "thread-web",
        text: "桌面直聊 ping",
      });

      const detail = await readWorkspaceThreadDetailSurface(workspacePath, "thread-web");
      const messages = detail.data.thread?.messages ?? [];
      const latestMessage = messages.at(-1);
      const systemMessage = Array.isArray(capturedBody.messages)
        ? (capturedBody.messages as Array<Record<string, unknown>>).find((message) => message.role === "system")
        : undefined;

      expect(capturedBody).not.toHaveProperty("tools");
      expect(String(systemMessage?.content || "")).toContain("当前处于桌面直聊模式");
      expect(String(systemMessage?.content || "")).toContain("不能假装已经调用工具");
      expect(latestMessage?.assistant).toBe("桌面本地直聊已回应");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
