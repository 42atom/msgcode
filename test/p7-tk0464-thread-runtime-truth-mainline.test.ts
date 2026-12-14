import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { close, patchThreadRuntime, resolveEffectiveThreadRuntime } from "../src/runtime/thread-store.js";
import { resolveRunner } from "../src/runtime/session-orchestrator.js";

describe("tk0464: thread runtime truth mainline", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    close();
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("resolves runtime by thread first and falls back to workspace model when thread model is empty", async () => {
    const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0464-"));
    tempRoots.push(workspacePath);

    await fs.mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "config.json"),
      JSON.stringify({
        "runtime.kind": "agent",
        "runtime.lane": "api",
        "provider.api": "openai",
        "model.api.text": "gpt-4.1",
      }, null, 2),
      "utf8",
    );
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "threads", "2026-04-03_runtime.md"),
      [
        "---",
        "threadId: thread-runtime",
        "chatId: feishu:thread-runtime",
        "title: thread runtime",
        "transport: feishu",
        `workspacePath: ${workspacePath}`,
        "createdAt: 2026-04-03T00:00:00.000Z",
        "runtimeKind: agent",
        "agentProvider: deepseek",
        "model: ",
        "---",
        "",
      ].join("\n"),
      "utf8",
    );

    const resolved = await resolveEffectiveThreadRuntime({
      workspacePath,
      chatId: "feishu:thread-runtime",
    });

    expect(resolved.source).toBe("thread");
    expect(resolved.runtime).toMatchObject({
      kind: "agent",
      provider: "deepseek",
      model: "gpt-4.1",
    });
  });

  it("patches thread runtime in place and lets resolveRunner consume thread kind first", async () => {
    const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0464-runner-"));
    tempRoots.push(workspacePath);

    await fs.mkdir(path.join(workspacePath, ".msgcode", "threads"), { recursive: true });
    await fs.writeFile(
      path.join(workspacePath, ".msgcode", "config.json"),
      JSON.stringify({
        "runtime.kind": "agent",
        "runtime.lane": "local",
        "provider.local": "lmstudio",
        "model.local.text": "qwen3-coder",
      }, null, 2),
      "utf8",
    );
    const threadPath = path.join(workspacePath, ".msgcode", "threads", "2026-04-03_thread.md");
    await fs.writeFile(
      threadPath,
      [
        "---",
        "threadId: thread-1",
        "chatId: web:thread-1",
        "title: thread 1",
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

    await patchThreadRuntime({
      workspacePath,
      threadId: "thread-1",
      runtime: {
        kind: "tmux",
        provider: "claude-code",
      },
    });

    const rewritten = await fs.readFile(threadPath, "utf8");
    const runner = await resolveRunner(workspacePath, "web:thread-1");

    expect(rewritten).toContain("runtimeKind: tmux");
    expect(rewritten).toContain("agentProvider: claude-code");
    expect(rewritten).toContain("tmuxClient: claude-code");
    expect(runner).toEqual({
      runner: "tmux",
      runnerConfig: "claude-code",
    });
  });
});
