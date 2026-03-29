import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("tk0419: channel-aware output format prompt contract", () => {
  let tmpDir = "";
  let workspacePath = "";

  beforeEach(async () => {
    tmpDir = createTempDir("msgcode-channel-format-");
    workspacePath = path.join(tmpDir, "workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
    process.env.AGENT_CONTEXT_WINDOW_TOKENS = "4096";
    process.env.AGENT_RESERVED_OUTPUT_TOKENS = "1024";
    process.env.AGENT_CHARS_PER_TOKEN = "2";

    const { clearRuntimeCapabilityCache } = await import("../src/capabilities.js");
    clearRuntimeCapabilityCache();
  });

  afterEach(async () => {
    delete process.env.AGENT_CONTEXT_WINDOW_TOKENS;
    delete process.env.AGENT_RESERVED_OUTPUT_TOKENS;
    delete process.env.AGENT_CHARS_PER_TOKEN;

    const { clearRuntimeCapabilityCache } = await import("../src/capabilities.js");
    clearRuntimeCapabilityCache();

    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("feishu 应注入纯文本输出约束", async () => {
    const { assembleAgentContext } = await import(
      `../src/runtime/context-policy.js?case=tk0419-feishu-${Date.now()}`
    );

    const result = await assembleAgentContext({
      source: "message",
      chatId: "feishu:oc_tk0419",
      prompt: "请回答当前消息。",
      workspacePath,
      currentChannel: "feishu",
      currentMessageId: "om_tk0419_feishu",
      runId: "run-tk0419-feishu",
      sessionKey: "session:v1:tk0419:feishu",
    });

    expect(result.prompt).toContain("[当前输出格式约束]");
    expect(result.prompt).toContain("当前渠道是 feishu");
    expect(result.prompt).toContain("只输出纯文本");
    expect(result.prompt).toContain("不要使用 markdown");
  });

  it("unknown 渠道不应注入额外格式约束", async () => {
    const { assembleAgentContext } = await import(
      `../src/runtime/context-policy.js?case=tk0419-unknown-${Date.now()}`
    );

    const result = await assembleAgentContext({
      source: "message",
      chatId: "chat-tk0419-unknown",
      prompt: "请回答当前消息。",
      workspacePath,
      currentChannel: "unknown",
      currentMessageId: "unknown_tk0419_message",
      runId: "run-tk0419-unknown",
      sessionKey: "session:v1:tk0419:unknown",
    });

    expect(result.prompt).not.toContain("[当前输出格式约束]");
  });

  it("desktop 线程输入应按 desktop-ui 入口注入 markdown 允许约束", async () => {
    const { assembleAgentContext } = await import(
      `../src/runtime/context-policy.js?case=tk0419-desktop-ui-${Date.now()}`
    );

    const result = await assembleAgentContext({
      source: "message",
      chatId: "chat-tk0419-desktop",
      prompt: "请回答当前消息。",
      workspacePath,
      currentChannel: "unknown",
      currentSpeakerId: "desktop-ui",
      currentMessageId: "desktop_tk0419_ui_message",
      runId: "run-tk0419-desktop-ui",
      sessionKey: "session:v1:tk0419:desktop-ui",
    });

    expect(result.prompt).toContain("[当前输出格式约束]");
    expect(result.prompt).toContain("当前入口是 desktop-ui");
    expect(result.prompt).toContain("可以使用 markdown");
  });
});
