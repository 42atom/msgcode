import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
} from "../src/config/user-config.js";
import { runAgentChat } from "../src/agent-backend/chat.js";
import { runVision } from "../src/runners/vision.js";

type FetchFn = typeof globalThis.fetch;

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0461-"));
}

function tinyPngBase64(): string {
  return "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z4zQAAAAASUVORK5CYII=";
}

describe("tk0461: capability preference resolution mainline", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    globalThis.fetch = originalFetch;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("falls through to the second brain candidate when the first provider request fails", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig({
      version: 1,
      updatedAtMs: 0,
      providers: {
        openai: {
          id: "openai",
          name: "OpenAI",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://openai.example",
          apiKeys: [{ id: "key-openai", label: "OpenAI", apiKey: "openai-key", enabled: true }],
          enabled: true,
          fallbackTextModel: "gpt-4.1",
          models: {
            "gpt-4.1": { id: "gpt-4.1", name: "GPT-4.1", enabled: true, discovered: false },
          },
        },
        deepseek: {
          id: "deepseek",
          name: "DeepSeek",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://deepseek.example",
          apiKeys: [{ id: "key-deepseek", label: "DeepSeek", apiKey: "deepseek-key", enabled: true }],
          enabled: true,
          fallbackTextModel: "deepseek-chat",
          models: {
            "deepseek-chat": { id: "deepseek-chat", name: "DeepSeek Chat", enabled: true, discovered: false },
          },
        },
      },
    } as any);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      capabilities: {
        brain: {
          candidates: [
            { providerId: "openai", modelId: "gpt-4.1", enabled: true },
            { providerId: "deepseek", modelId: "deepseek-chat", enabled: true },
          ],
        },
        vision: { candidates: [] },
        tts: { candidates: [] },
        asr: { candidates: [] },
      },
    });

    const requestedHosts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedHosts.push(url);
      if (url.startsWith("https://openai.example")) {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: "brain-fallback-ok",
            },
            finish_reason: "stop",
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as FetchFn;

    const answer = await runAgentChat({ prompt: "ping" });

    expect(answer).toBe("brain-fallback-ok");
    expect(requestedHosts[0]).toContain("openai.example");
    expect(requestedHosts[1]).toContain("deepseek.example");
  });

  it("uses the vision candidate chain and retries the second provider when the first fails", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    const workspacePath = path.join(root, "workspace");
    const imagePath = path.join(workspacePath, "sample.png");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await fs.mkdir(workspacePath, { recursive: true });
    await fs.writeFile(imagePath, Buffer.from(tinyPngBase64(), "base64"));

    await writeProvidersConfig({
      version: 1,
      updatedAtMs: 0,
      providers: {
        openai: {
          id: "openai",
          name: "OpenAI",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://openai.example",
          apiKeys: [{ id: "key-openai", label: "OpenAI", apiKey: "openai-key", enabled: true }],
          enabled: true,
          fallbackTextModel: "gpt-4.1",
          models: {
            "gpt-4.1": { id: "gpt-4.1", name: "GPT-4.1", enabled: true, discovered: false },
          },
        },
        lmstudio: {
          id: "lmstudio",
          name: "LM Studio",
          kind: "local",
          protocol: "openai-compatible",
          baseUrl: "http://127.0.0.1:1234",
          apiKeys: [],
          enabled: true,
          fallbackTextModel: "glm-4.6v",
          models: {
            "glm-4.6v": { id: "glm-4.6v", name: "GLM-4.6V", enabled: true, discovered: false },
          },
        },
      },
    } as any);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      capabilities: {
        brain: { candidates: [] },
        vision: {
          candidates: [
            { providerId: "openai", modelId: "gpt-4.1", enabled: true },
            { providerId: "lmstudio", modelId: "glm-4.6v", enabled: true },
          ],
        },
        tts: { candidates: [] },
        asr: { candidates: [] },
      },
    });

    const requestedHosts: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedHosts.push(url);
      if (url.startsWith("https://openai.example")) {
        return new Response("vision unavailable", { status: 503 });
      }
      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              content: "vision-fallback-ok",
            },
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as FetchFn;

    const result = await runVision({
      workspacePath,
      imagePath,
      userQuery: "说出图里有什么",
    });

    expect(result.success).toBe(true);
    expect(result.textPreview).toContain("vision-fallback-ok");
    expect(requestedHosts.some((url) => url.includes("openai.example"))).toBe(true);
    expect(requestedHosts.some((url) => url.includes("127.0.0.1:1234"))).toBe(true);
  });

  it("fails loudly in user language when brain candidates are missing", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig({ version: 1, updatedAtMs: 0, providers: {} } as any);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      capabilities: {
        brain: { candidates: [] },
        vision: { candidates: [] },
        tts: { candidates: [] },
        asr: { candidates: [] },
      },
    });

    await expect(runAgentChat({ prompt: "ping" })).rejects.toThrow("大脑模型未配置");
  });
});
