import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { patchSettings } from "../src/config/settings.js";
import { readSettingsGlobalSurface } from "../src/runtime/settings-global-surface.js";
import { writeProvidersConfig, type UserProvidersConfig } from "../src/config/user-config.js";

const execFileAsync = promisify(execFile);

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-settings-surface-"));
}

describe("P7-TK0412: settings truth access baseline", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;
  const originalCwd = process.cwd();

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    process.chdir(originalCwd);
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("缺全局文件时仍返回稳定读面与具体路径", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    await fs.mkdir(configDir, { recursive: true });

    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.chdir(root);

    const { data, warnings } = await readSettingsGlobalSurface();

    expect(data.configDir).toBe(configDir);
    expect(data.settings.path).toBe(path.join(configDir, "settings.json"));
    expect(data.settings.exists).toBe(false);
    expect(data.settings.source).toBe("default");
    expect(data.settings.data.appearance.theme).toBe("system");
    expect(data.providerCatalog.path).toContain("src/config/provider-catalog.ts");
    expect(data.providers.path).toBe(path.join(configDir, "providers.json"));
    expect(data.providers.exists).toBe(false);
    expect(data.providers.source).toBe("default");
    expect(data.providers.data.providers.minimax?.kind).toBe("api");
    expect(data.providers.data.providers.lmstudio?.kind).toBe("local");
    expect(data.agentDefaults.path).toBe(path.join(configDir, "agent_defaults.json"));
    expect(data.agentDefaults.exists).toBe(false);
    expect(data.agentDefaults.source).toBe("default");
    expect(data.agentDefaults.data.defaults.api.provider).toBe("minimax");
    expect(warnings.some((warning) => warning.code === "SETTINGS_GLOBAL_PROVIDERS_READ_FAILED")).toBe(true);
    expect(warnings.some((warning) => warning.code === "SETTINGS_GLOBAL_AGENT_DEFAULTS_READ_FAILED")).toBe(true);
  });

  it("settings.json 损坏时应大声告密并降级为 fallback", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, "settings.json"), "{\n  \"appearance\": {\n", "utf8");

    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.chdir(root);

    const { data, warnings } = await readSettingsGlobalSurface();

    expect(data.settings.exists).toBe(true);
    expect(data.settings.source).toBe("fallback");
    expect(data.settings.data.appearance.theme).toBe("system");
    expect(
      warnings.some((warning) => warning.code === "SETTINGS_GLOBAL_SETTINGS_READ_FAILED"),
    ).toBe(true);
  });

  it("appliance settings-global 应通过同一读面返回 settings 与 providers 真相", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    await fs.mkdir(configDir, { recursive: true });
    await fs.writeFile(path.join(configDir, "agent_defaults.json"), `${JSON.stringify({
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
      features: {},
    }, null, 2)}\n`, "utf8");
    await fs.writeFile(path.join(configDir, "runtime_global.json"), `${JSON.stringify({
      version: 1,
      updatedAtMs: 0,
      workspace: {
        root: path.join(root, "workspaces"),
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
    }, null, 2)}\n`, "utf8");

    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.chdir(root);

    await patchSettings({
      appearance: {
        theme: "dark",
      },
      notifications: {
        soundEnabled: false,
      },
    });

    const providers: UserProvidersConfig = {
      version: 1,
      updatedAtMs: 0,
      providers: {
        openai: {
          id: "openai",
          name: "OpenAI",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://api.openai.com",
          apiKeys: [
            {
              id: "key-primary",
              label: "Primary",
              apiKey: "json-openai-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "gpt-5.4",
          models: {
            "gpt-5.4": {
              id: "gpt-5.4",
              name: "GPT-5.4",
              enabled: true,
              discovered: false,
            },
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
          fallbackTextModel: "auto",
          models: {},
        },
      },
    };
    await writeProvidersConfig(providers);

    const { stdout } = await execFileAsync("node", [
      "--import",
      "tsx",
      "/Users/admin/GitProjects/msgcode/src/cli.ts",
      "appliance",
      "settings-global",
      "--json",
    ], {
      cwd: "/Users/admin/GitProjects/msgcode",
      env: {
        ...process.env,
        MSGCODE_CONFIG_DIR: configDir,
      },
    });

    const payload = JSON.parse(stdout);
    expect(payload.command).toBe("msgcode appliance settings-global");
    expect(payload.exitCode).toBe(0);
    expect(payload.data.configDir).toBe(configDir);
    expect(payload.data.settings.path).toBe(path.join(configDir, "settings.json"));
    expect(payload.data.settings.data.appearance.theme).toBe("dark");
    expect(payload.data.settings.data.notifications.soundEnabled).toBe(false);
    expect(payload.data.providerCatalog.path).toContain("src/config/provider-catalog.ts");
    expect(payload.data.providers.path).toBe(path.join(configDir, "providers.json"));
    expect(payload.data.providers.data.providers.openai.models["gpt-5.4"].name).toBe("GPT-5.4");
    expect(payload.data.providers.data.providers.openai.apiKeys).toEqual([
      {
        id: "key-primary",
        label: "Primary",
        apiKey: "json-openai-key",
        enabled: true,
      },
    ]);
    expect(payload.data.agentDefaults.path).toBe(path.join(configDir, "agent_defaults.json"));
    expect(payload.data.agentDefaults.data.defaults.api.provider).toBe("openai");
    expect(payload.data.agentDefaults.data.defaults.local.provider).toBe("lmstudio");
  });
});
