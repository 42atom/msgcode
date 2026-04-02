import { afterEach, describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function seedRuntimeGlobal(configDir: string): Promise<void> {
  await writeJson(path.join(configDir, "providers.json"), {
    version: 1,
    updatedAtMs: 0,
    providers: {
      minimax: {
        id: "minimax",
        name: "MiniMax",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://api.minimax.chat/v1",
        apiKey: "json-minimax-key",
        enabled: true,
        fallbackTextModel: "MiniMax-M1",
        models: {},
      },
      lmstudio: {
        id: "lmstudio",
        name: "LM Studio",
        kind: "local",
        protocol: "openai-compatible",
        baseUrl: "http://127.0.0.1:1234/v1",
        apiKey: "",
        enabled: true,
        fallbackTextModel: "auto",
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
      root: path.join(configDir, "workspaces"),
      defaultDir: "default",
    },
    transports: {
      enabled: ["feishu"],
      feishu: {
        appId: "cli_test",
        appSecret: "cli_secret",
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
          feishu: ["ou_owner"],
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

function runSecurityScenario(
  configDir: string,
  message: Record<string, unknown>,
): { owner: boolean; check: { allowed: boolean; reason?: string; sender?: string } } {
  const securityModuleUrl = `${pathToFileURL(path.join(process.cwd(), "src/security.js")).toString()}?case=${Date.now()}-${Math.random()}`;
  const script = `
    const mod = await import(${JSON.stringify(securityModuleUrl)});
    const message = JSON.parse(process.env.MSGCODE_TEST_MESSAGE ?? "{}");
    const payload = {
      owner: mod.isOwnerMessage(message),
      check: mod.checkWhitelist(message),
    };
    process.stdout.write(JSON.stringify(payload));
  `;
  const output = execFileSync(process.execPath, ["-e", script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      MSGCODE_CONFIG_DIR: configDir,
      MSGCODE_ENV_BOOTSTRAPPED: "1",
      MSGCODE_TEST_MESSAGE: JSON.stringify(message),
    },
    encoding: "utf8",
  });
  return JSON.parse(output) as { owner: boolean; check: { allowed: boolean; reason?: string; sender?: string } };
}

describe("tk0456: owner primary ids runtime gate mainline", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("treats primaryIds.feishu as owner identity without requiring whitelist", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0456-owner-"));
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    await seedRuntimeGlobal(configDir);

    const result = runSecurityScenario(configDir, {
      id: "msg-1",
      transport: "feishu",
      chatId: "feishu:oc_primary",
      sender: "ou_owner",
      handle: "ou_owner",
      isFromMe: false,
      isGroup: false,
      text: "hello",
    });

    expect(result.owner).toBe(true);
    expect(result.check).toEqual({
      allowed: true,
      sender: "ou_owner",
    });
  });

  it("keeps non-owner senders behind the existing gate", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0456-non-owner-"));
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    await seedRuntimeGlobal(configDir);

    const result = runSecurityScenario(configDir, {
      id: "msg-2",
      transport: "feishu",
      chatId: "feishu:oc_primary",
      sender: "ou_other",
      handle: "ou_other",
      isFromMe: false,
      isGroup: false,
      text: "hello",
    });

    expect(result.owner).toBe(false);
    expect(result.check.allowed).toBe(false);
    expect(result.check.sender).toBe("ou_other");
    expect(result.check.reason).toContain("发送者不在白名单中");
  });
});
