import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

async function writeWorkspaceConfig(workspacePath: string, config: Record<string, unknown>): Promise<void> {
  const configDir = path.join(workspacePath, ".msgcode");
  await fs.mkdir(configDir, { recursive: true });
  await fs.writeFile(path.join(configDir, "config.json"), JSON.stringify(config, null, 2), "utf-8");
}

describe("P7-TK0409: provider/model 真相基线", () => {
  let tmpRoot = "";
  let workspacePath = "";
  let configDir = "";
  const envBackup: Record<string, string | undefined> = {};
  const envKeys = [
    "MSGCODE_CONFIG_DIR",
    "LOCAL_AGENT_BACKEND",
    "MSGCODE_API_PROVIDER",
    "AGENT_BACKEND",
    "OPENAI_BASE_URL",
    "LMSTUDIO_BASE_URL",
  ] as const;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0409-"));
    workspacePath = path.join(tmpRoot, "workspace");
    configDir = path.join(tmpRoot, "config");

    for (const key of envKeys) {
      envBackup[key] = process.env[key];
    }

    await fs.mkdir(workspacePath, { recursive: true });
    process.env.MSGCODE_CONFIG_DIR = configDir;
    process.env.LOCAL_AGENT_BACKEND = "omlx";
    process.env.MSGCODE_API_PROVIDER = "deepseek";
    delete process.env.AGENT_BACKEND;
    process.env.OPENAI_BASE_URL = "https://api.openai.com";
    process.env.LMSTUDIO_BASE_URL = "http://127.0.0.1:1234";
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

  it("providers.json 缺失时返回内置 provider registry", async () => {
    const { readProviderRegistry } = await import("../src/config/providers.js");

    const registry = await readProviderRegistry();
    expect(registry.version).toBe(1);
    expect(Object.keys(registry.providers).sort()).toEqual([
      "deepseek",
      "lmstudio",
      "minimax",
      "omlx",
      "openai",
    ]);
    expect(registry.providers.lmstudio.kind).toBe("local");
    expect(registry.providers.omlx.enabled).toBe(true);
    expect(registry.providers.openai.apiKeyRef).toBe("env:OPENAI_API_KEY");
  });

  it("writeProviderRegistry 应落盘 providers.json", async () => {
    const { buildDefaultProviderRegistry, writeProviderRegistry, readProviderRegistry, getProviderRegistryPath } = await import("../src/config/providers.js");

    const registry = buildDefaultProviderRegistry();
    registry.providers.openai.models["gpt-5.4"] = {
      id: "gpt-5.4",
      label: "GPT-5.4",
      enabled: true,
      discovered: false,
      capabilities: { text: true, vision: true },
    };

    await writeProviderRegistry(registry);

    const persisted = JSON.parse(await fs.readFile(getProviderRegistryPath(), "utf-8"));
    expect(persisted.providers.openai.models["gpt-5.4"].label).toBe("GPT-5.4");

    const loaded = await readProviderRegistry();
    expect(loaded.providers.openai.models["gpt-5.4"].capabilities?.vision).toBe(true);
  });

  it("setAgentProvider 应同步 api/local provider binding", async () => {
    const { setAgentProvider, loadWorkspaceConfig } = await import("../src/config/workspace.js");

    await setAgentProvider(workspacePath, "minimax");
    let config = await loadWorkspaceConfig(workspacePath);
    expect(config["agent.provider"]).toBe("minimax");
    expect(config["provider.api"]).toBe("minimax");

    await setAgentProvider(workspacePath, "agent-backend");
    config = await loadWorkspaceConfig(workspacePath);
    expect(config["agent.provider"]).toBe("agent-backend");
    expect(config["provider.local"]).toBe("omlx");
  });

  it("getBranchProvider 应兼容旧 agent.provider 和 env fallback", async () => {
    const { getBranchProvider, setBranchProvider } = await import("../src/config/workspace.js");

    await writeWorkspaceConfig(workspacePath, {
      "agent.provider": "openai",
    });

    expect(await getBranchProvider(workspacePath, "api")).toBe("openai");
    expect(await getBranchProvider(workspacePath, "local")).toBe("omlx");

    await setBranchProvider(workspacePath, "api", "deepseek");
    expect(await getBranchProvider(workspacePath, "api")).toBe("deepseek");
  });
});
