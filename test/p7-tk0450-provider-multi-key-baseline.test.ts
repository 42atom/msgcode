import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  resolveApiProviderRuntime,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
} from "../src/config/user-config.js";
import { runAgentChat } from "../src/agent-backend/chat.js";
import { runAgentToolLoop } from "../src/agent-backend/tool-loop.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0450-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0450=${Date.now()}-${Math.random()}`);
}

describe("tk0450: provider multi key baseline", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    globalThis.fetch = originalFetch;
    const { clearProviderRuntimeKeyState } = await import("../src/agent-backend/config.js");
    clearProviderRuntimeKeyState();
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("provider patch 应把单 key 收成有序 apiKeys，并让 runtime 取第一个启用 key", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://openai.example",
        enabled: true,
        fallbackTextModel: "gpt-5.4",
        apiKeys: [
          { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: false },
          { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
        ],
        models: [],
      },
    });

    const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
    expect(persistedProviders.providers.openai.apiKeys).toEqual([
      { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: false },
      { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
    ]);
    expect(persistedProviders.providers.openai.apiKey).toBeUndefined();

    const runtime = resolveApiProviderRuntime("openai");
    expect(runtime.apiKey).toBe("backup-key");
    expect(runtime.apiKeys.map((entry) => entry.id)).toEqual(["key-primary", "key-backup"]);
  });

  it("重排 apiKeys 顺序后，runtime 应切到新的第一把可用 key", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://openai.example",
        enabled: true,
        fallbackTextModel: "gpt-5.4",
        apiKeys: [
          { id: "key-disabled", label: "Disabled", apiKey: "disabled-key", enabled: false },
          { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: true },
          { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
        ],
        models: [],
      },
    });

    await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://openai.example",
        enabled: true,
        fallbackTextModel: "gpt-5.4",
        apiKeys: [
          { id: "key-disabled", label: "Disabled", apiKey: "disabled-key", enabled: false },
          { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
          { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: true },
        ],
        models: [],
      },
    });

    const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
    expect(persistedProviders.providers.openai.apiKeys.map((entry: { id: string }) => entry.id)).toEqual([
      "key-disabled",
      "key-backup",
      "key-primary",
    ]);

    const runtime = resolveApiProviderRuntime("openai");
    expect(runtime.apiKey).toBe("backup-key");
    expect(runtime.apiKeys.map((entry) => entry.id)).toEqual([
      "key-disabled",
      "key-backup",
      "key-primary",
    ]);
  });

  it("手动 probe 不应把会话态结果回写 providers.json", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

    await runPatchSettingsProviders({
      providerId: "deepseek",
      provider: {
        id: "deepseek",
        name: "DeepSeek",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://deepseek.example",
        enabled: true,
        fallbackTextModel: "deepseek-chat",
        apiKeys: [
          { id: "key-a", label: "A", apiKey: "deepseek-key-a", enabled: true },
          { id: "key-b", label: "B", apiKey: "deepseek-key-b", enabled: true },
        ],
        models: [],
      },
    });

    const providersBeforeProbe = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));

    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({
        data: [
          { id: "deepseek-chat" },
          { id: "deepseek-reasoner" },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    const result = await runProbeSettingsProvider({
      providerId: "deepseek",
      persistModels: false,
    });

    expect(result.status).toBe("ok");

    const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
    expect(persistedProviders.providers.deepseek.models).toEqual(providersBeforeProbe.providers.deepseek.models);
    expect(persistedProviders.providers.deepseek.apiKeys).toEqual([
      { id: "key-a", label: "A", apiKey: "deepseek-key-a", enabled: true },
      { id: "key-b", label: "B", apiKey: "deepseek-key-b", enabled: true },
    ]);
  });

  it("provider chat 应在 401 后只在同 provider 内切一次备用 key，并在后续请求复用内存态结果", async () => {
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
          enabled: true,
          fallbackTextModel: "gpt-5.4",
          apiKeys: [
            { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: true },
            { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
          ],
          models: {
            "gpt-5.4": {
              id: "gpt-5.4",
              name: "gpt-5.4",
              enabled: true,
              discovered: false,
            },
          },
        },
      },
    } as any);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "api",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        api: {
          provider: "openai",
        },
      },
      capabilities: {
        ...buildDefaultAgentDefaultsConfig().capabilities,
        brain: {
          candidates: [
            {
              providerId: "openai",
              modelId: "gpt-5.4",
              enabled: true,
            },
          ],
        },
      },
    });

    const requests: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const authHeader = new Headers(init?.headers).get("authorization") ?? "";
      requests.push(authHeader);
      if (requests.length === 1) {
        return new Response("unauthorized", { status: 401 });
      }
      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: requests.length === 2 ? "pong-1" : "pong-2",
            },
            finish_reason: "stop",
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    const firstAnswer = await runAgentChat({ prompt: "ping-1" });
    const secondAnswer = await runAgentChat({ prompt: "ping-2" });

    expect(firstAnswer).toBe("pong-1");
    expect(secondAnswer).toBe("pong-2");
    expect(requests).toEqual([
      "Bearer primary-key",
      "Bearer backup-key",
      "Bearer backup-key",
    ]);
  });

  it("tool loop 轮次请求也应遵守同 provider 一次被动 failover", async () => {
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
          enabled: true,
          fallbackTextModel: "gpt-5.4",
          apiKeys: [
            { id: "key-primary", label: "Primary", apiKey: "primary-key", enabled: true },
            { id: "key-backup", label: "Backup", apiKey: "backup-key", enabled: true },
          ],
          models: {
            "gpt-5.4": {
              id: "gpt-5.4",
              name: "gpt-5.4",
              enabled: true,
              discovered: false,
            },
          },
        },
      },
    } as any);
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "api",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        api: {
          provider: "openai",
        },
      },
      capabilities: {
        ...buildDefaultAgentDefaultsConfig().capabilities,
        brain: {
          candidates: [
            {
              providerId: "openai",
              modelId: "gpt-5.4",
              enabled: true,
            },
          ],
        },
      },
    });

    await fs.mkdir(path.join(root, "workspace"), { recursive: true });

    const requests: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const authHeader = new Headers(init?.headers).get("authorization") ?? "";
      requests.push(authHeader);
      if (requests.length === 1) {
        return new Response("rate limited", { status: 429 });
      }
      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: "tool-loop-ok",
            },
            finish_reason: "stop",
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    const result = await runAgentToolLoop({
      prompt: "ping",
      tools: [],
      workspacePath: path.join(root, "workspace"),
    });

    expect(result.answer).toBe("tool-loop-ok");
    expect(requests).toEqual([
      "Bearer primary-key",
      "Bearer backup-key",
    ]);
  });
});
