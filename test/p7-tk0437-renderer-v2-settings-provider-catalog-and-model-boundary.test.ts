import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  clearRuntimeCapabilityCache,
  resolveRuntimeCapabilities,
} from "../src/capabilities.js";
import {
  resolveProviderChatCompletionsPath,
  resolveProviderModelsListPath,
} from "../src/config/provider-catalog.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultRuntimeGlobalConfig,
  buildDefaultProvidersConfig,
  getAgentDefaultsConfigPath,
  getProvidersConfigPath,
  resolveApiProviderRuntime,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { readSettingsGlobalSurface } from "../src/runtime/settings-global-surface.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0437-"));
}

describe("tk0437: renderer-v2 settings provider catalog and model boundary", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("default providers.json 只保留已配置 provider，catalog 单独承载候选", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { data } = await readSettingsGlobalSurface();

    expect(Object.keys(data.providers.data.providers)).toEqual(["minimax", "lmstudio"]);
    expect(data.providerCatalog.data.some((entry) => entry.id === "openai")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "kimi")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "minimax")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "minimax-api")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "fireworks")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "zhipu-coding")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "z-ai-coding")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "custom-api")).toBe(true);
  });

  it("MiniMax Token Plan 与按量 API 模板应预填不同 endpoint 与默认模型", async () => {
    const defaults = buildDefaultProvidersConfig();

    expect(defaults.providers.minimax.baseUrl).toBe("https://api.minimaxi.com/anthropic");
    expect(defaults.providers.minimax.fallbackTextModel).toBe("MiniMax-M2.7");
    expect(resolveProviderChatCompletionsPath({
      kind: "api",
      protocol: "anthropic-compatible",
      baseUrl: defaults.providers.minimax.baseUrl,
    })).toBe("/v1/messages");

    expect(resolveProviderModelsListPath({
      providerId: "minimax-api",
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://api.minimaxi.com",
    })).toBe("/v1/models");
    expect(resolveProviderChatCompletionsPath({
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://api.minimaxi.com",
    })).toBe("/v1/chat/completions");
  });

  it("provider fallback text model 只从 providers.json 读取", async () => {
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
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "json-openai-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "gpt-4.1-mini",
          models: {},
        },
      },
    });
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        api: {
          provider: "openai",
          slots: {
            text: {
              model: "legacy-slot-model",
            },
          },
        },
      },
    });

    const runtime = resolveApiProviderRuntime("openai");

    expect(runtime.model).toBe("gpt-4.1-mini");
  });

  it("默认 custom api provider 应进入自己的 runtime，而不是静默掉回本地 provider", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig({
      version: 1,
      updatedAtMs: 0,
      providers: {
        "custom-api-1": {
          id: "custom-api-1",
          name: "Custom API 1",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://custom-api.example/v1",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "custom-api-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "custom-api-model",
          models: {},
        },
      },
    });
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "api",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        api: {
          provider: "custom-api-1",
        },
      },
    });

    const { resolveAgentBackendRuntime } = await import("../src/agent-backend/config.js");
    const runtime = resolveAgentBackendRuntime();

    expect(runtime.id).toBe("openai");
    expect(runtime.providerId).toBe("custom-api-1");
    expect(runtime.baseUrl).toBe("https://custom-api.example/v1");
    expect(runtime.apiKey).toBe("custom-api-key");
    expect(runtime.activeApiKeyId).toBe("key-primary");
    expect(runtime.model).toBe("custom-api-model");
  });

  it("默认 custom local provider 的 capability/runtime 应走自己的 baseUrl", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(getProvidersConfigPath(), `${JSON.stringify({
      version: 1,
      updatedAtMs: 0,
      providers: {
        "custom-local-1": {
          id: "custom-local-1",
          name: "Custom Local 1",
          kind: "local",
          protocol: "openai-compatible",
          baseUrl: "http://127.0.0.1:2233",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "custom-local-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "custom-local-model",
          models: {},
        },
      },
    }, null, 2)}\n`);
    await fs.writeFile(getAgentDefaultsConfigPath(), `${JSON.stringify({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "local",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        local: {
          provider: "custom-local-1",
        },
      },
    }, null, 2)}\n`);

    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return new Response(JSON.stringify({
        data: [
          {
            id: "custom-local-model",
            max_context_length: 24576,
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    try {
      clearRuntimeCapabilityCache();
      const { resolveAgentBackendRuntime } = await import("../src/agent-backend/config.js");
      const runtime = resolveAgentBackendRuntime();
      const caps = await resolveRuntimeCapabilities();

      expect(runtime.id).toBe("local-openai");
      expect(runtime.providerId).toBe("custom-local-1");
      expect(runtime.localBackendId).toBe("custom-local-1");
      expect(runtime.baseUrl).toBe("http://127.0.0.1:2233");
      expect(runtime.model).toBe("custom-local-model");
      expect(requestedUrl).toBe("http://127.0.0.1:2233/v1/models");
      expect(caps.provider).toBe("local-openai");
      expect(caps.providerId).toBe("custom-local-1");
      expect(caps.contextWindowTokens).toBe(24576);
    } finally {
      clearRuntimeCapabilityCache();
      globalThis.fetch = originalFetch;
    }
  });

  it("智谱 / Z.AI 的 paas v4 endpoint 应切到非 /v1 的 openai-compatible 路径", async () => {
    expect(resolveProviderModelsListPath({
      providerId: "zhipu",
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    })).toBe("/models");
    expect(resolveProviderModelsListPath({
      providerId: "z-ai-coding",
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://api.z.ai/api/coding/paas/v4",
    })).toBe("/models");
    expect(resolveProviderChatCompletionsPath({
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
    })).toBe("/chat/completions");
    expect(resolveProviderChatCompletionsPath({
      kind: "api",
      protocol: "openai-compatible",
      baseUrl: "https://api.openai.com",
    })).toBe("/v1/chat/completions");
  });

  it("开放平台 paas v4 provider 应把聊天请求发到 /chat/completions", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    const defaults = buildDefaultProvidersConfig();
    await writeProvidersConfig({
      ...defaults,
      providers: {
        ...defaults.providers,
        zhipu: {
          id: "zhipu",
          name: "智谱",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://open.bigmodel.cn/api/paas/v4",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "zhipu-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "glm-4.6",
          models: {
            "glm-4.6": {
              id: "glm-4.6",
              name: "glm-4.6",
              enabled: true,
              discovered: true,
            },
          },
        },
      },
    });
    await writeAgentDefaultsConfig({
      ...buildDefaultAgentDefaultsConfig(),
      activeLane: "api",
      defaults: {
        ...buildDefaultAgentDefaultsConfig().defaults,
        api: {
          provider: "zhipu",
        },
      },
      capabilities: {
        ...buildDefaultAgentDefaultsConfig().capabilities,
        brain: {
          candidates: [
            {
              providerId: "zhipu",
              modelId: "glm-4.6",
              enabled: true,
            },
          ],
        },
      },
    });
    await writeRuntimeGlobalConfig(buildDefaultRuntimeGlobalConfig());

    const originalFetch = globalThis.fetch;
    let requestedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: "zhipu ok",
            },
            finish_reason: "stop",
          },
        ],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;

    try {
      const { runAgentChat } = await import(`../src/agent-backend.js?tk0437-zhipu=${Date.now()}-${Math.random()}`);
      const answer = await runAgentChat({
        prompt: "hello",
      });

      expect(answer).toBe("zhipu ok");
      expect(requestedUrl).toBe("https://open.bigmodel.cn/api/paas/v4/chat/completions");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
