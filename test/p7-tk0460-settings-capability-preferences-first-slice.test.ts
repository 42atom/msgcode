import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
} from "../src/config/user-config.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0460-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0460=${Date.now()}-${Math.random()}`);
}

describe("tk0460: settings capability preferences first slice", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("adds a dedicated settings page and keeps tts/asr as honest placeholders", async () => {
    const [layoutSource, pageSource, i18nSource] = await Promise.all([
      fs.readFile(path.join(process.cwd(), "src/renderer-v2/src/routes/settings/+layout.svelte"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src/renderer-v2/src/routes/settings/capabilities/+page.svelte"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src/renderer-v2/src/lib/i18n.svelte.ts"), "utf8"),
    ]);

    expect(layoutSource).toContain('/settings/capabilities');
    expect(layoutSource).toContain("settings.nav.capabilities");
    expect(i18nSource).toContain('"settings.nav.capabilities": "能力偏好"');
    expect(pageSource).toContain("视觉模型");
    expect(pageSource).toContain("暂未接入 provider 主链");
    expect(pageSource).toContain("大脑模型");
  });

  it("persists brain/vision candidate chains into agent_defaults.json", async () => {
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
          apiKeys: [{ id: "key-openai", label: "OpenAI", apiKey: "openai-key", enabled: true }],
          enabled: true,
          fallbackTextModel: "gpt-4.1",
          models: {
            "gpt-4.1": { id: "gpt-4.1", name: "GPT-4.1", enabled: true, discovered: false },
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
          fallbackTextModel: "glm-4.6",
          models: {
            "glm-4.6": { id: "glm-4.6", name: "GLM-4.6", enabled: true, discovered: false },
          },
        },
      },
    } as any);
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsCapabilityPreferences } = await loadElectronMain();
    const result = await runPatchSettingsCapabilityPreferences({
      capabilities: {
        brain: {
          candidates: [
            { providerId: "openai", modelId: "gpt-4.1", enabled: true },
          ],
        },
        vision: {
          candidates: [
            { providerId: "lmstudio", modelId: "glm-4.6", enabled: true },
          ],
        },
      },
    });

    const persisted = JSON.parse(await fs.readFile(path.join(configDir, "agent_defaults.json"), "utf8"));
    expect(persisted.capabilities.brain.candidates).toEqual([
      { providerId: "openai", modelId: "gpt-4.1", enabled: true },
    ]);
    expect(persisted.capabilities.vision.candidates).toEqual([
      { providerId: "lmstudio", modelId: "glm-4.6", enabled: true },
    ]);
    expect(result.agentDefaults.data.capabilities.brain.candidates[0]).toEqual({
      providerId: "openai",
      modelId: "gpt-4.1",
      enabled: true,
    });
  });
});
