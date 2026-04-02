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

async function seedUserConfig(configDir: string, workspaceRoot: string): Promise<void> {
  await writeJson(path.join(configDir, "providers.json"), {
    version: 1,
    updatedAtMs: 0,
    providers: {
      openai: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://json-openai.example",
        apiKey: "json-openai-key",
        enabled: true,
        fallbackTextModel: "gpt-json",
        models: {},
      },
      minimax: {
        id: "minimax",
        name: "MiniMax",
        kind: "api",
        protocol: "anthropic-compatible",
        baseUrl: "https://json-minimax-anthropic.example",
        apiKey: "json-minimax-key",
        enabled: true,
        fallbackTextModel: "MiniMax-M1",
        models: {},
      },
      deepseek: {
        id: "deepseek",
        name: "DeepSeek",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://json-deepseek.example",
        apiKey: "json-deepseek-key",
        enabled: true,
        fallbackTextModel: "deepseek-chat",
        models: {},
      },
      lmstudio: {
        id: "lmstudio",
        name: "LM Studio",
        kind: "local",
        protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:1234",
        apiKey: "json-lmstudio-key",
        enabled: true,
        fallbackTextModel: "local-json",
        models: {},
      },
      omlx: {
        id: "omlx",
        name: "OMLX",
        kind: "local",
        protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:8000",
        apiKey: "json-omlx-key",
        enabled: false,
        fallbackTextModel: "omlx-json",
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
      },
      local: {
        provider: "lmstudio",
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
      root: workspaceRoot,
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

describe("P7-TK0432: user config single truth mainline", () => {
  let tempRoot = "";
  let configDir = "";
  let workspaceRoot = "";
  const envBackup: Record<string, string | undefined> = {};
  const envKeys = [
    "MSGCODE_CONFIG_DIR",
    "MSGCODE_ENV_BOOTSTRAPPED",
    "ROUTES_FILE_PATH",
    "WORKSPACE_ROOT",
    "OPENAI_API_KEY",
    "AGENT_BACKEND",
  ] as const;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0432-"));
    configDir = path.join(tempRoot, "config");
    workspaceRoot = path.join(tempRoot, "workspaces");
    await seedUserConfig(configDir, workspaceRoot);

    for (const key of envKeys) {
      envBackup[key] = process.env[key];
    }

    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = path.join(tempRoot, "routes.json");
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.WORKSPACE_ROOT = path.join(tempRoot, "shell-workspace-root");
    process.env.OPENAI_API_KEY = "shell-openai-key";
    process.env.AGENT_BACKEND = "deepseek";
  });

  afterEach(async () => {
    for (const key of envKeys) {
      if (typeof envBackup[key] === "undefined") {
        delete process.env[key];
      } else {
        process.env[key] = envBackup[key];
      }
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("JSON 真相存在时不再偷读 shell env 的 provider/model/secrets", async () => {
    const { resolveAgentBackendRuntime } = await loadModule<typeof import("../src/agent-backend/config.js")>("../src/agent-backend/config.js");
    const { config } = await loadModule<typeof import("../src/config.js")>("../src/config.js");

    const runtime = resolveAgentBackendRuntime();
    expect(runtime.id).toBe("openai");
    expect(runtime.apiKey).toBe("json-openai-key");
    expect(runtime.baseUrl).toBe("https://json-openai.example");
    expect(runtime.model).toBe("gpt-json");
    expect(config.workspaceRoot).toBe(workspaceRoot);
  });

  it("desktop config 在空白名单和零 transport 下仍可加载", async () => {
    await writeJson(path.join(configDir, "runtime_global.json"), {
      version: 1,
      updatedAtMs: 0,
      workspace: {
        root: workspaceRoot,
        defaultDir: "default",
      },
      transports: {
        enabled: [],
        feishu: {
          appId: "",
          appSecret: "",
          allowAll: false,
        },
      },
      security: {
        whitelist: {
          phones: [],
          emails: [],
        },
        owner: {
          onlyInGroup: false,
          identifiers: [],
          primaryIds: {
            imessage: [],
            feishu: [],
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

    const { config } = await loadModule<typeof import("../src/config.js")>("../src/config.js");

    expect(config.transports).toEqual([]);
    expect(config.workspaceRoot).toBe(workspaceRoot);
  });

  it("cmd-model 写回应落 agent_defaults.json，而不是用户 .env", async () => {
    const workspacePath = path.join(workspaceRoot, "alpha");
    await fs.mkdir(workspacePath, { recursive: true });
    process.env.WORKSPACE_ROOT = workspaceRoot;

    const { createRoute } = await loadModule<typeof import("../src/routes/store.js")>("../src/routes/store.js");
    createRoute("feishu:chat-alpha", "alpha", { botType: "agent-backend" });

    const { handleApiCommand } = await loadModule<typeof import("../src/routes/cmd-model.js")>("../src/routes/cmd-model.js");
    const result = await handleApiCommand({
      chatId: "feishu:chat-alpha",
      args: ["deepseek"],
      raw: "/api deepseek",
      command: "/api",
      rawArgs: "deepseek",
    });

    expect(result.success).toBe(true);

    const defaults = JSON.parse(await fs.readFile(path.join(configDir, "agent_defaults.json"), "utf8"));
    expect(defaults.defaults.api.provider).toBe("deepseek");
    expect(defaults.activeLane).toBe("api");

    await expect(fs.access(path.join(configDir, ".env"))).rejects.toThrow();
  });
});
