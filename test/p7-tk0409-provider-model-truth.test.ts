import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function loadModule<T>(specifier: string): Promise<T> {
  return import(`${specifier}?case=${Date.now()}-${Math.random()}`) as Promise<T>;
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeUserConfig(configDir: string): Promise<void> {
  await writeJson(path.join(configDir, "providers.json"), {
    version: 1,
    updatedAtMs: 0,
    providers: {
      openai: {
        id: "openai",
        kind: "api",
        type: "openai",
        label: "OpenAI",
        enabled: true,
        connection: { baseUrl: "https://json-openai.example/v1" },
        auth: { apiKey: "json-openai-key" },
        models: {},
      },
      deepseek: {
        id: "deepseek",
        kind: "api",
        type: "deepseek",
        label: "DeepSeek",
        enabled: true,
        connection: { baseUrl: "https://json-deepseek.example" },
        auth: { apiKey: "json-deepseek-key" },
        models: {},
      },
      minimax: {
        id: "minimax",
        kind: "api",
        type: "minimax",
        label: "MiniMax",
        enabled: true,
        connection: { baseUrl: "https://json-minimax.example" },
        auth: { apiKey: "json-minimax-key" },
        runtime: { anthropicBaseUrl: "https://json-minimax-anthropic.example" },
        models: {},
      },
      lmstudio: {
        id: "lmstudio",
        kind: "local",
        type: "lmstudio",
        label: "LM Studio",
        enabled: true,
        connection: { baseUrl: "http://127.0.0.1:1234" },
        auth: { apiKey: "json-lmstudio-key" },
        runtime: {
          nativeApiEnabled: true,
          supportsModelLifecycle: true,
          modelsListPath: "/api/v1/models",
          timeoutMs: 120000,
        },
        models: {},
      },
      omlx: {
        id: "omlx",
        kind: "local",
        type: "omlx",
        label: "OMLX",
        enabled: false,
        connection: { baseUrl: "http://127.0.0.1:8000" },
        auth: { apiKey: "json-omlx-key" },
        runtime: {
          nativeApiEnabled: false,
          supportsModelLifecycle: false,
          modelsListPath: "/v1/models",
          modelsStatusPath: "/v1/models/status",
          timeoutMs: 120000,
        },
        models: {},
      },
    },
  });

  await writeJson(path.join(configDir, "agent_defaults.json"), {
    version: 1,
    updatedAtMs: 0,
    activeLane: "api",
    defaults: {
      api: {
        provider: "openai",
        slots: {
          text: { model: "gpt-json" },
        },
      },
      local: {
        provider: "lmstudio",
        slots: {
          text: { model: "local-json" },
          vision: { model: "vision-json" },
          embedding: { model: "embedding-json" },
        },
      },
      tmux: {
        client: "codex",
      },
    },
    features: {
      enableMcp: true,
      ttsAutoMaxChars: 180,
      qwenTtsRefAudio: "/tmp/ref.wav",
    },
  });

  await writeJson(path.join(configDir, "runtime_global.json"), {
    version: 1,
    updatedAtMs: 0,
    workspace: {
      root: path.join(configDir, "..", "workspace-root"),
      defaultDir: "default",
    },
    transports: {
      enabled: ["feishu"],
      feishu: {
        appId: "cli-test-app",
        appSecret: "cli-test-secret",
        allowAll: false,
      },
    },
    security: {
      whitelist: {
        phones: [],
        emails: ["test@example.com"],
      },
      owner: {
        onlyInGroup: false,
        identifiers: ["test@example.com"],
        primaryIds: {
          imessage: [],
          feishu: ["ou_test_primary_owner"],
          telegram: [],
          discord: [],
        },
      },
    },
    supervisor: {
      enabled: true,
      temperature: 0.1,
      maxTokens: 300,
    },
    logging: {
      level: "info",
    },
    agent: {},
  });
}

describe("P7-TK0409: provider/model 真相基线", () => {
  let tmpRoot = "";
  let workspacePath = "";
  let configDir = "";
  const envBackup: Record<string, string | undefined> = {};
  const envKeys = [
    "MSGCODE_CONFIG_DIR",
    "MSGCODE_ENV_BOOTSTRAPPED",
    "OPENAI_API_KEY",
    "AGENT_BACKEND",
    "LOCAL_AGENT_BACKEND",
    "MSGCODE_API_PROVIDER",
  ] as const;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0409-"));
    workspacePath = path.join(tmpRoot, "workspace");
    configDir = path.join(tmpRoot, "config");

    for (const key of envKeys) {
      envBackup[key] = process.env[key];
    }

    await fs.mkdir(workspacePath, { recursive: true });
    await writeUserConfig(configDir);

    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.OPENAI_API_KEY = "shell-openai-key";
    process.env.AGENT_BACKEND = "deepseek";
    process.env.LOCAL_AGENT_BACKEND = "omlx";
    process.env.MSGCODE_API_PROVIDER = "deepseek";
  });

  afterEach(async () => {
    for (const key of envKeys) {
      if (typeof envBackup[key] === "undefined") {
        delete process.env[key];
      } else {
        process.env[key] = envBackup[key];
      }
    }
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("provider registry 应只读 providers.json，不再透传 env:* 引用", async () => {
    const { readProviderRegistry } = await loadModule<typeof import("../src/config/providers.js")>("../src/config/providers.js");

    const registry = await readProviderRegistry();
    expect(registry.providers.openai.connection?.baseUrl).toBe("https://json-openai.example/v1");
    expect(registry.providers.openai.auth?.apiKey).toBe("json-openai-key");
    expect(registry.providers.openai).not.toHaveProperty("apiKeyRef");
  });

  it("agent backend runtime 应优先使用 JSON provider/model/secrets", async () => {
    const { resolveAgentBackendRuntime } = await loadModule<typeof import("../src/agent-backend/config.js")>("../src/agent-backend/config.js");

    const runtime = resolveAgentBackendRuntime();
    expect(runtime.id).toBe("openai");
    expect(runtime.baseUrl).toBe("https://json-openai.example/v1");
    expect(runtime.apiKey).toBe("json-openai-key");
    expect(runtime.model).toBe("gpt-json");
  });

  it("setAgentProvider 应同步 workspace binding 到 JSON 默认 local provider", async () => {
    const { setAgentProvider, loadWorkspaceConfig, getBranchProvider } = await loadModule<typeof import("../src/config/workspace.js")>("../src/config/workspace.js");

    await setAgentProvider(workspacePath, "agent-backend");
    const config = await loadWorkspaceConfig(workspacePath);
    expect(config["provider.local"]).toBe("lmstudio");
    expect(await getBranchProvider(workspacePath, "local")).toBe("lmstudio");
  });

  it("缺少 providers.json 时应明确失败", async () => {
    await fs.rm(path.join(configDir, "providers.json"));
    const { readProviderRegistry } = await loadModule<typeof import("../src/config/providers.js")>("../src/config/providers.js");

    await expect(readProviderRegistry()).rejects.toThrow(/providers\.json/);
  });
});
