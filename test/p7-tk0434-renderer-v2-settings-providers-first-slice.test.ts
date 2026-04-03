import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createThreadSurfaceIpcWhitelist } from "../src/electron/preload.js";
import {
  createThreadSurfaceBridge,
  getProbeSettingsProviderChannel,
  getPatchSettingsProvidersChannel,
} from "../src/electron/thread-surface-bridge.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultRuntimeGlobalConfig,
  buildDefaultProvidersConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
  writeRuntimeGlobalConfig,
} from "../src/config/user-config.js";
import { readSettingsGlobalSurface } from "../src/runtime/settings-global-surface.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-providers-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0434=${Date.now()}-${Math.random()}`);
}

async function withPatchedFetch(
  handler: () => Promise<void>,
  payload: unknown,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof globalThis.fetch;
    await handler();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function buildReadyRuntimeGlobalConfig() {
  const config = buildDefaultRuntimeGlobalConfig();
  return {
    ...config,
    transports: {
      ...config.transports,
      feishu: {
        ...config.transports.feishu,
        appId: "test-app-id",
        appSecret: "test-app-secret",
      },
    },
  };
}

describe("tk0434: renderer-v2 settings providers first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("settings-global 读面应携带 provider catalog、providers 与 agent_defaults 真相", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { data } = await readSettingsGlobalSurface();

    expect(data.providerCatalog.path).toContain("src/config/provider-catalog.ts");
    expect(Array.isArray(data.providerCatalog.data)).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "openai")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "kimi")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "minimax")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "minimax-api")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "siliconflow")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "zhipu")).toBe(true);
    expect(data.providerCatalog.data.some((entry) => entry.id === "z-ai")).toBe(true);
    expect(data.providers.path).toBe(path.join(configDir, "providers.json"));
    expect(data.providers.data.providers.minimax.kind).toBe("api");
    expect(data.providers.data.providers.lmstudio.kind).toBe("local");
    expect(data.agentDefaults.path).toBe(path.join(configDir, "agent_defaults.json"));
    expect(data.agentDefaults.data.defaults.api.provider).toBe("minimax");
    expect(data.agentDefaults.data.defaults.local.provider).toBe("lmstudio");
  });

  it("provider patch 应直接写回 flat providers.json 与 agent_defaults.json", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig(buildReadyRuntimeGlobalConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    const result = await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://openai.example",
        apiKeys: [
          {
            id: "key-primary",
            label: "Primary",
            apiKey: "ui-openai-key",
            enabled: true,
          },
        ],
        enabled: true,
        fallbackTextModel: "gpt-5.4",
        models: [],
      },
      defaults: {
        api: {
          provider: "openai",
        },
      },
    });

    expect(result.providers.source).toBe("providers.json");
    expect(result.providers.data.providers.openai.baseUrl).toBe("https://openai.example");
    expect(result.providers.data.providers.openai.apiKeys).toEqual([
      {
        id: "key-primary",
        label: "Primary",
        apiKey: "ui-openai-key",
        enabled: true,
      },
    ]);
    expect(result.providers.data.providers.openai.protocol).toBe("openai-compatible");
    expect(result.providers.data.providers.openai.fallbackTextModel).toBe("gpt-5.4");
    expect(result.agentDefaults.data.activeLane).toBe("api");
    expect(result.agentDefaults.data.defaults.api.provider).toBe("openai");

    const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
    const persistedDefaults = JSON.parse(await fs.readFile(path.join(configDir, "agent_defaults.json"), "utf8"));

    expect(persistedProviders.providers.openai.baseUrl).toBe("https://openai.example");
    expect(persistedProviders.providers.openai.apiKeys).toEqual([
      {
        id: "key-primary",
        label: "Primary",
        apiKey: "ui-openai-key",
        enabled: true,
      },
    ]);
    expect(persistedProviders.providers.openai.fallbackTextModel).toBe("gpt-5.4");
    expect(persistedDefaults.activeLane).toBe("api");
    expect(persistedDefaults.defaults.api.provider).toBe("openai");
    expect(persistedDefaults.defaults.api.slots).toBeUndefined();
  });

  it("switches activeLane to local when a local default provider is chosen", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig(buildReadyRuntimeGlobalConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    const result = await runPatchSettingsProviders({
      defaults: {
        local: {
          provider: "lmstudio",
        },
      },
    });

    expect(result.agentDefaults.data.activeLane).toBe("local");
    expect(result.agentDefaults.data.defaults.local.provider).toBe("lmstudio");

    const persistedDefaults = JSON.parse(await fs.readFile(path.join(configDir, "agent_defaults.json"), "utf8"));
    expect(persistedDefaults.activeLane).toBe("local");
  });

  it("deletes a provider and rewires the default branch when the deleted provider was selected", async () => {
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
        apiKeys: [
          {
            id: "key-primary",
            label: "Primary",
            apiKey: "openai-key",
            enabled: true,
          },
        ],
        enabled: true,
        models: [],
      },
    });

    await runPatchSettingsProviders({
      defaults: {
        api: {
          provider: "openai",
        },
      },
    });

    const result = await runPatchSettingsProviders({
      providerId: "openai",
      removeProvider: true,
    });

    expect(result.providers.data.providers.openai).toBeUndefined();
    expect(result.agentDefaults.data.defaults.api.provider).toBe("minimax");

    const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
    const persistedDefaults = JSON.parse(await fs.readFile(path.join(configDir, "agent_defaults.json"), "utf8"));

    expect(persistedProviders.providers.openai).toBeUndefined();
    expect(persistedDefaults.defaults.api.provider).toBe("minimax");
  });

  it("rejects deleting the last provider of a lane", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    await expect(
      runPatchSettingsProviders({
        providerId: "minimax",
        removeProvider: true,
      }),
    ).rejects.toThrow("至少保留一个API provider");
  });

  it("rejects kind-mismatched default provider loudly", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig(buildReadyRuntimeGlobalConfig());

    const { runPatchSettingsProviders } = await loadElectronMain();

    await expect(
      runPatchSettingsProviders({
        defaults: {
          local: {
            provider: "minimax",
          },
        },
      }),
    ).rejects.toThrow("provider minimax 不是 local provider");
  });

  it("provider probe 应返回测通状态、延迟和模型候选", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig(buildReadyRuntimeGlobalConfig());

    await withPatchedFetch(async () => {
      const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

      await runPatchSettingsProviders({
        providerId: "openai",
        provider: {
          id: "openai",
          name: "OpenAI",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://probe-openai.example",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "probe-openai-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "",
          models: [],
        },
      });

      const result = await runProbeSettingsProvider({
        providerId: "openai",
      });

      expect(result.providerId).toBe("openai");
      expect(result.kind).toBe("api");
      expect(result.status).toBe("ok");
      expect(result.modelCount).toBe(2);
      expect(result.models.map((entry: { id: string }) => entry.id)).toEqual(["gpt-5.4", "gpt-4.1-mini"]);
      expect(result.suggestedTextModel).toBe("gpt-5.4");
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(typeof result.checkedAtMs).toBe("number");
    }, {
      data: [
        { id: "gpt-5.4" },
        { id: "gpt-4.1-mini" },
      ],
    });
  });

  it("provider probe 应把发现模型与当前草稿连接信息写回 providers.json", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    await withPatchedFetch(async () => {
      const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

      await runPatchSettingsProviders({
        providerId: "deepseek",
        provider: {
          id: "deepseek",
          name: "DeepSeek",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://probe-deepseek.example",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "probe-deepseek-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "",
          models: [],
        },
      });

      const result = await runProbeSettingsProvider({
        providerId: "deepseek",
        persistModels: true,
      });

      expect(result.status).toBe("ok");
      expect(result.suggestedTextModel).toBe("deepseek-chat");

      const persistedProviders = JSON.parse(await fs.readFile(path.join(configDir, "providers.json"), "utf8"));
      expect(persistedProviders.providers.deepseek.enabled).toBe(true);
      expect(persistedProviders.providers.deepseek.baseUrl).toBe("https://probe-deepseek.example");
      expect(persistedProviders.providers.deepseek.apiKeys).toEqual([
        {
          id: "key-primary",
          label: "Primary",
          apiKey: "probe-deepseek-key",
          enabled: true,
        },
      ]);
      expect(persistedProviders.providers.deepseek.fallbackTextModel).toBe("deepseek-chat");
      expect(persistedProviders.providers.deepseek.models["deepseek-chat"]).toEqual({
        id: "deepseek-chat",
        name: "deepseek-chat",
        enabled: true,
        discovered: true,
      });
      expect(persistedProviders.providers.deepseek.models["deepseek-reasoner"]).toEqual({
        id: "deepseek-reasoner",
        name: "deepseek-reasoner",
        enabled: true,
        discovered: true,
      });
    }, {
      data: [
        { id: "deepseek-chat" },
        { id: "deepseek-reasoner" },
      ],
    });
  });

  it("provider probe 应对 paas v4 openai-compatible provider 使用 /models", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());
    await writeRuntimeGlobalConfig(buildReadyRuntimeGlobalConfig());

    const originalFetch = globalThis.fetch;
    let requestedUrl = "";

    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrl = String(input);
        return new Response(JSON.stringify({
          data: [
            { id: "glm-4.6" },
          ],
        }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof globalThis.fetch;

      const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

      await runPatchSettingsProviders({
        providerId: "zhipu",
        provider: {
          id: "zhipu",
          name: "智谱",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://open.bigmodel.cn/api/paas/v4",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "probe-zhipu-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "",
          models: [],
        },
      });

      const result = await runProbeSettingsProvider({
        providerId: "zhipu",
      });

      expect(result.status).toBe("ok");
      expect(requestedUrl).toBe("https://open.bigmodel.cn/api/paas/v4/models");
      expect(result.suggestedTextModel).toBe("glm-4.6");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("exposes the provider patch channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { ok: true };
      },
    });

    await expect(
      bridge.patchSettingsProviders({
        defaults: {
          api: {
            provider: "openai",
          },
        },
      }),
    ).resolves.toEqual({ ok: true });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-patch-settings-providers",
        request: {
          defaults: {
            api: {
              provider: "openai",
            },
          },
        },
      },
    ]);
  });

  it("exposes the provider probe channel through the preload bridge", async () => {
    const calls: Array<{ channel: string; request: unknown }> = [];
    const bridge = createThreadSurfaceBridge({
      async invoke(channel: string, request: unknown) {
        calls.push({ channel, request });
        return { status: "ok" };
      },
    });

    await expect(
      bridge.probeSettingsProvider({
        providerId: "openai",
      }),
    ).resolves.toEqual({ status: "ok" });

    expect(calls).toEqual([
      {
        channel: "msgcode:thread-probe-settings-provider",
        request: {
          providerId: "openai",
        },
      },
    ]);
  });

  it("whitelists the provider patch invoke channel", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getPatchSettingsProvidersChannel(), {
      defaults: {
        local: {
          provider: "lmstudio",
        },
      },
    });

    expect(calls).toEqual([getPatchSettingsProvidersChannel()]);
  });

  it("whitelists the provider probe invoke channel", async () => {
    const calls: string[] = [];
    const whitelist = createThreadSurfaceIpcWhitelist({
      async invoke(channel: string) {
        calls.push(channel);
        return null;
      },
      on() {},
      off() {},
    });

    await whitelist.invoke(getProbeSettingsProviderChannel(), {
      providerId: "openai",
    });

    expect(calls).toEqual([getProbeSettingsProviderChannel()]);
  });

  it("activates provider routes in the Settings left nav", async () => {
    const layoutPath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte");
    const source = await fs.readFile(layoutPath, "utf8");

    expect(source).toContain('/settings/providers-api');
    expect(source).toContain('/settings/providers-local');
    expect(source).toContain('aiLineIcon');
    expect(source).toContain('dockerModelIcon');
    expect(source).toContain('href={buildHashHref(item.routeId)}');
    expect(source).not.toContain('resolve(item.routeId)');
  });

  it("keeps the provider pages on the bridge side of the boundary", async () => {
    const apiPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/providers-api/+page.svelte");
    const localPagePath = path.join(process.cwd(), "src/renderer-v2/src/routes/settings/providers-local/+page.svelte");
    const editorPath = path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-providers-editor.svelte");
    const apiSource = await fs.readFile(apiPagePath, "utf8");
    const localSource = await fs.readFile(localPagePath, "utf8");
    const editorSource = await fs.readFile(editorPath, "utf8");

    expect(apiSource).toContain("SettingsProvidersEditor");
    expect(localSource).toContain("SettingsProvidersEditor");
    expect(apiSource).not.toContain("/config/");
    expect(apiSource).not.toContain("/runtime/");
    expect(localSource).not.toContain("/config/");
    expect(localSource).not.toContain("/runtime/");
    expect(editorSource).toContain("获取模型");
    expect(editorSource).toContain("协议类型");
    expect(editorSource).toContain("providerCatalog");
    expect(editorSource).toContain("添加 key");
    expect(editorSource).toContain("全部测通");
    expect(editorSource).toContain("手动添加");
    expect(editorSource).not.toContain("Fallback Text Model");
    expect(editorSource).not.toContain("当前 thread model override 不会回写这里");
  });

  it("keeps key switching on the provider page and reuses apiKeys order as the only truth", async () => {
    const editorPath = path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-providers-editor.svelte");
    const editorSource = await fs.readFile(editorPath, "utf8");

    expect(editorSource).toContain("当前 key");
    expect(editorSource).toContain("设为当前");
    expect(editorSource).toContain("第一把启用且有值");
    expect(editorSource).not.toContain("activeKeyId");
    expect(editorSource).not.toContain("activeKeyStore");
    expect(editorSource).not.toContain("sharedKeyPool");
  });
});
