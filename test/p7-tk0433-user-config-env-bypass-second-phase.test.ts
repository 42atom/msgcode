import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

type FetchFn = typeof globalThis.fetch;
const execFileAsync = promisify(execFile);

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
        kind: "api",
        type: "openai",
        label: "OpenAI",
        enabled: true,
        connection: { baseUrl: "https://json-openai.example/v1" },
        auth: { apiKey: "json-openai-key" },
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
      deepseek: {
        id: "deepseek",
        kind: "api",
        type: "deepseek",
        label: "DeepSeek",
        enabled: true,
        connection: { baseUrl: "https://json-deepseek.example/v1" },
        auth: { apiKey: "json-deepseek-key" },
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
          timeoutMs: 120000,
          nativeApiEnabled: true,
          supportsModelLifecycle: true,
          modelsListPath: "/api/v1/models",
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
          timeoutMs: 120000,
          nativeApiEnabled: false,
          supportsModelLifecycle: false,
          modelsListPath: "/v1/models",
          modelsStatusPath: "/v1/models/status",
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
        },
      },
      tmux: {
        client: "codex",
      },
    },
    features: {},
  });

  await writeJson(path.join(configDir, "runtime_global.json"), {
    version: 1,
    updatedAtMs: 0,
    workspace: {
      root: workspaceRoot,
      defaultDir: "json-default",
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

describe("P7-TK0433: user config env bypass second phase", () => {
  let tempRoot = "";
  let configDir = "";
  let jsonWorkspaceRoot = "";
  let originalFetch: FetchFn;
  const envKeys = [
    "MSGCODE_CONFIG_DIR",
    "MSGCODE_ENV_BOOTSTRAPPED",
    "ROUTES_FILE_PATH",
    "WORKSPACE_ROOT",
    "MSGCODE_DEFAULT_WORKSPACE_DIR",
    "AGENT_BACKEND",
    "OPENAI_BASE_URL",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "MINIMAX_BASE_URL",
    "MINIMAX_API_KEY",
    "MINIMAX_MODEL",
    "DEEPSEEK_BASE_URL",
    "DEEPSEEK_API_KEY",
    "DEEPSEEK_MODEL",
  ] as const;
  const envBackup: Record<string, string | undefined> = {};

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0433-"));
    configDir = path.join(tempRoot, "config");
    jsonWorkspaceRoot = path.join(tempRoot, "json-workspaces");
    await seedUserConfig(configDir, jsonWorkspaceRoot);

    originalFetch = globalThis.fetch;
    for (const key of envKeys) {
      envBackup[key] = process.env[key];
    }

    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.ROUTES_FILE_PATH = path.join(tempRoot, "routes.json");
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    process.env.WORKSPACE_ROOT = path.join(tempRoot, "shell-workspaces");
    process.env.MSGCODE_DEFAULT_WORKSPACE_DIR = "shell-default";
    process.env.AGENT_BACKEND = "minimax";
    process.env.OPENAI_BASE_URL = "https://shell-openai.example/v1";
    process.env.OPENAI_API_KEY = "shell-openai-key";
    process.env.OPENAI_MODEL = "shell-openai-model";
    process.env.MINIMAX_BASE_URL = "https://shell-minimax.example";
    process.env.MINIMAX_API_KEY = "shell-minimax-key";
    process.env.MINIMAX_MODEL = "shell-minimax-model";
    process.env.DEEPSEEK_BASE_URL = "https://shell-deepseek.example/v1";
    process.env.DEEPSEEK_API_KEY = "shell-deepseek-key";
    process.env.DEEPSEEK_MODEL = "shell-deepseek-model";
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    for (const key of envKeys) {
      if (typeof envBackup[key] === "undefined") {
        delete process.env[key];
      } else {
        process.env[key] = envBackup[key];
      }
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("store 与 cmd-bind 应只认 runtime_global.json 的 workspace 真相", async () => {
    const script = `
      import { createRoute, getWorkspaceRootForDisplay } from ${JSON.stringify(path.join("/Users/admin/GitProjects/msgcode", "src/routes/store.ts"))};
      import { handleWhereCommand } from ${JSON.stringify(path.join("/Users/admin/GitProjects/msgcode", "src/routes/cmd-bind.ts"))};

      const entry = createRoute("feishu:chat-alpha", "alpha/project");
      const result = await handleWhereCommand({ chatId: "feishu:unbound-chat", args: [] });

      console.log(JSON.stringify({
        workspaceRoot: getWorkspaceRootForDisplay(),
        workspacePath: entry.workspacePath,
        whereMessage: result.message,
      }));
    `;
    const { stdout } = await execFileAsync("node", ["--import", "tsx", "--eval", script], {
      cwd: "/Users/admin/GitProjects/msgcode",
      env: {
        ...process.env,
        MSGCODE_CONFIG_DIR: configDir,
        ROUTES_FILE_PATH: path.join(tempRoot, "routes.json"),
        WORKSPACE_ROOT: path.join(tempRoot, "shell-workspaces"),
        MSGCODE_DEFAULT_WORKSPACE_DIR: "shell-default",
      },
    });
    const payload = JSON.parse(stdout);

    expect(payload.workspaceRoot).toBe(jsonWorkspaceRoot);
    expect(payload.workspacePath).toBe(path.join(jsonWorkspaceRoot, "alpha/project"));
    expect(payload.whereMessage).toContain(path.join(jsonWorkspaceRoot, "json-default"));
    expect(payload.whereMessage).not.toContain("shell-default");
    expect(payload.whereMessage).not.toContain(path.join(tempRoot, "shell-workspaces"));
  });

  it("capabilities 应只认 JSON provider/model/secrets，不再偷读 shell env", async () => {
    let requestedUrl = "";
    let requestedAuth = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input);
      requestedAuth = String((init?.headers as Record<string, string> | undefined)?.authorization || "");
      return new Response(JSON.stringify({
        data: [{ id: "gpt-json", max_context_length: 128000 }],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as FetchFn;

    const { resolveRuntimeCapabilities } = await loadModule<typeof import("../src/capabilities.js")>("../src/capabilities.js");
    const caps = await resolveRuntimeCapabilities();

    expect(caps.provider).toBe("openai");
    expect(caps.model).toBe("gpt-json");
    expect(caps.source).toBe("api-models");
    expect(requestedUrl).toBe("https://json-openai.example/v1/models");
    expect(requestedAuth).toBe("Bearer json-openai-key");
  });

  it("context-policy 缺省 provider 应跟随 JSON 主链，不再回退 AGENT_BACKEND env", async () => {
    let requestedUrl = "";
    let requestedAuth = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input);
      requestedAuth = String((init?.headers as Record<string, string> | undefined)?.authorization || "");
      return new Response(JSON.stringify({
        data: [{ id: "gpt-json", max_context_length: 128000 }],
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as FetchFn;

    const { assembleAgentContext } = await loadModule<typeof import("../src/runtime/context-policy.js")>("../src/runtime/context-policy.js");
    const assembled = await assembleAgentContext({
      source: "message",
      chatId: "feishu:chat-alpha",
      prompt: "hello",
    });

    expect(assembled.contextWindowTokens).toBe(128000);
    expect(requestedUrl).toBe("https://json-openai.example/v1/models");
    expect(requestedAuth).toBe("Bearer json-openai-key");
  });
});
