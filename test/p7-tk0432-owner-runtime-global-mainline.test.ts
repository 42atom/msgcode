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
      minimax: {
        id: "minimax",
        kind: "api",
        type: "minimax",
        label: "MiniMax",
        enabled: true,
        connection: { baseUrl: "https://api.minimax.chat" },
        auth: { apiKey: "json-minimax-key" },
        models: {},
      },
      lmstudio: {
        id: "lmstudio",
        kind: "local",
        type: "lmstudio",
        label: "LM Studio",
        enabled: true,
        connection: { baseUrl: "http://127.0.0.1:1234" },
        auth: { apiKey: "" },
        runtime: {
          timeoutMs: 120000,
          nativeApiEnabled: true,
          supportsModelLifecycle: true,
          modelsListPath: "/api/v1/models",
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
        provider: "minimax",
        slots: {
          text: { model: "MiniMax-M1" },
        },
      },
      local: {
        provider: "lmstudio",
        slots: {
          text: { model: "auto" },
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
      defaultDir: "default",
    },
    transports: {
      enabled: ["feishu"],
      feishu: {
        appId: "app-id",
        appSecret: "app-secret",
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
}

describe("P7-TK0432: owner command writes runtime_global truth", () => {
  let tempRoot = "";
  let configDir = "";
  let workspaceRoot = "";
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalEnvBootstrapped = process.env.MSGCODE_ENV_BOOTSTRAPPED;

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0432-owner-"));
    configDir = path.join(tempRoot, "config");
    workspaceRoot = path.join(tempRoot, "workspaces");
    await seedUserConfig(configDir, workspaceRoot);
    process.env.MSGCODE_CONFIG_DIR = configDir;
    delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
  });

  afterEach(async () => {
    if (typeof originalConfigDir === "undefined") {
      delete process.env.MSGCODE_CONFIG_DIR;
    } else {
      process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    }

    if (typeof originalEnvBootstrapped === "undefined") {
      delete process.env.MSGCODE_ENV_BOOTSTRAPPED;
    } else {
      process.env.MSGCODE_ENV_BOOTSTRAPPED = originalEnvBootstrapped;
    }

    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("/owner 与 /owner-only 应写回 runtime_global.json，而不是 .env", async () => {
    const { handleOwnerCommand, handleOwnerOnlyCommand } = await loadModule<typeof import("../src/routes/cmd-owner.js")>("../src/routes/cmd-owner.js");

    const ownerResult = await handleOwnerCommand({
      chatId: "feishu:test",
      args: ["owner@example.com"],
    });

    expect(ownerResult.success).toBe(true);
    expect(ownerResult.message).toContain("runtime_global.json");

    const ownerOnlyResult = await handleOwnerOnlyCommand({
      chatId: "feishu:test",
      args: ["on"],
    });

    expect(ownerOnlyResult.success).toBe(true);
    expect(ownerOnlyResult.message).toContain("runtime_global.json");

    const runtimeGlobal = JSON.parse(await fs.readFile(path.join(configDir, "runtime_global.json"), "utf8"));
    expect(runtimeGlobal.security.owner.identifiers).toEqual(["owner@example.com"]);
    expect(runtimeGlobal.security.owner.onlyInGroup).toBe(true);
    expect(runtimeGlobal.security.whitelist.emails).toEqual(["owner@example.com"]);

    await expect(fs.access(path.join(configDir, ".env"))).rejects.toThrow();
  });

  it("/owner-only on 在未设置 owner 时应明确失败", async () => {
    const { handleOwnerOnlyCommand } = await loadModule<typeof import("../src/routes/cmd-owner.js")>("../src/routes/cmd-owner.js");

    const result = await handleOwnerOnlyCommand({
      chatId: "feishu:test",
      args: ["on"],
    });

    expect(result.success).toBe(false);
    expect(result.message).toContain("未设置 owner.identifiers");
  });
});
