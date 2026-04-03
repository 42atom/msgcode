import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  getProvidersConfigPath,
  writeAgentDefaultsConfig,
  writeProvidersConfig,
} from "../src/config/user-config.js";

async function makeTempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "msgcode-tk0462-"));
}

async function loadElectronMain() {
  return import(`../src/electron/main.js?tk0462=${Date.now()}-${Math.random()}`);
}

describe("tk0462: provider model list seed and refresh", () => {
  const tempRoots: string[] = [];
  const originalConfigDir = process.env.MSGCODE_CONFIG_DIR;

  afterEach(async () => {
    process.env.MSGCODE_CONFIG_DIR = originalConfigDir;
    await Promise.all(tempRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it("seeds default providers.json with catalog models for the default chat provider", () => {
    const defaults = buildDefaultProvidersConfig();

    expect(defaults.providers.minimax.fallbackTextModel).toBe("MiniMax-M2.7");
    expect(defaults.providers.minimax.models["MiniMax-M2.7"]).toEqual({
      id: "MiniMax-M2.7",
      name: "MiniMax-M2.7",
      enabled: true,
      discovered: false,
    });
  });

  it("seeds new providers from catalog and writes refreshed models back into providers.json", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

    const patchResult = await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com",
        apiKeys: [
          {
            id: "primary",
            label: "Primary",
            apiKey: "seed-openai-key",
            enabled: true,
          },
        ],
        enabled: true,
        fallbackTextModel: "",
        models: [],
      },
    });

    expect(patchResult.providers.data.providers.openai.fallbackTextModel).toBe("gpt-5.4");
    expect(patchResult.providers.data.providers.openai.models["gpt-5.4"]).toEqual({
      id: "gpt-5.4",
      name: "GPT-5.4",
      enabled: true,
      discovered: false,
    });
    expect(patchResult.providers.data.providers.openai.models["gpt-4.1-mini"]).toEqual({
      id: "gpt-4.1-mini",
      name: "GPT-4.1 Mini",
      enabled: true,
      discovered: false,
    });

    const seededProviders = JSON.parse(await fs.readFile(getProvidersConfigPath(), "utf8"));
    expect(seededProviders.providers.openai.models["gpt-5.4"].discovered).toBe(false);

    await runProbeSettingsProvider(
      {
        providerId: "openai",
        persistModels: true,
      },
      {
        probeProvider: async () => ({
          providerId: "openai",
          kind: "api",
          status: "ok",
          message: "connected",
          latencyMs: 12,
          checkedAtMs: 1_712_345_678_000,
          modelCount: 2,
          suggestedTextModel: "gpt-5.4",
          models: [
            { id: "gpt-5.4", label: "GPT-5.4" },
            { id: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
          ],
        }),
      },
    );

    const refreshedProviders = JSON.parse(await fs.readFile(getProvidersConfigPath(), "utf8"));
    expect(refreshedProviders.providers.openai.models["gpt-5.4"]).toEqual({
      id: "gpt-5.4",
      name: "GPT-5.4",
      enabled: true,
      discovered: true,
    });
    expect(refreshedProviders.providers.openai.models["gpt-4.1-mini"]).toEqual({
      id: "gpt-4.1-mini",
      name: "GPT-4.1 Mini",
      enabled: true,
      discovered: true,
    });
  });

  it("keeps unsaved draft model edits when refresh persists discovered models", async () => {
    const root = await makeTempRoot();
    tempRoots.push(root);
    const configDir = path.join(root, "config");
    process.env.MSGCODE_CONFIG_DIR = configDir;

    await writeProvidersConfig(buildDefaultProvidersConfig());
    await writeAgentDefaultsConfig(buildDefaultAgentDefaultsConfig());

    const { runPatchSettingsProviders, runProbeSettingsProvider } = await loadElectronMain();

    await runPatchSettingsProviders({
      providerId: "openai",
      provider: {
        id: "openai",
        name: "OpenAI",
        kind: "api",
        protocol: "openai-compatible",
        baseUrl: "https://api.openai.com",
        apiKeys: [
          {
            id: "primary",
            label: "Primary",
            apiKey: "draft-openai-key",
            enabled: true,
          },
        ],
        enabled: true,
        fallbackTextModel: "gpt-5.4",
        models: [
          {
            id: "gpt-5.4",
            name: "GPT-5.4",
            enabled: true,
            discovered: false,
          },
          {
            id: "gpt-4.1-mini",
            name: "GPT-4.1 Mini",
            enabled: true,
            discovered: false,
          },
        ],
      },
    });

    await runProbeSettingsProvider(
      {
        providerId: "openai",
        persistModels: true,
        provider: {
          id: "openai",
          name: "OpenAI",
          kind: "api",
          protocol: "openai-compatible",
          baseUrl: "https://api.openai.com",
          apiKeys: [
            {
              id: "primary",
              label: "Primary",
              apiKey: "draft-openai-key",
              enabled: true,
            },
          ],
          enabled: true,
          fallbackTextModel: "gpt-5.4",
          models: [
            {
              id: "gpt-5.4",
              name: "GPT-5.4",
              enabled: false,
              discovered: false,
            },
            {
              id: "gpt-4.1-mini",
              name: "GPT-4.1 Mini",
              enabled: true,
              discovered: false,
            },
            {
              id: "custom-preview",
              name: "Custom Preview",
              enabled: true,
              discovered: false,
            },
          ],
        },
      },
      {
        probeProvider: async () => ({
          providerId: "openai",
          kind: "api",
          status: "ok",
          message: "connected",
          latencyMs: 8,
          checkedAtMs: 1_712_345_678_111,
          modelCount: 2,
          suggestedTextModel: "gpt-5.4",
          models: [
            { id: "gpt-5.4", label: "GPT-5.4" },
            { id: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
          ],
        }),
      },
    );

    const refreshedProviders = JSON.parse(await fs.readFile(getProvidersConfigPath(), "utf8"));
    expect(refreshedProviders.providers.openai.models["gpt-5.4"]).toEqual({
      id: "gpt-5.4",
      name: "GPT-5.4",
      enabled: false,
      discovered: true,
    });
    expect(refreshedProviders.providers.openai.models["custom-preview"]).toEqual({
      id: "custom-preview",
      name: "Custom Preview",
      enabled: true,
      discovered: false,
    });
  });

  it("keeps provider settings, main composer, and capability preferences on provider.models truth", async () => {
    const [providerEditorSource, mainPageSource, capabilityPageSource] = await Promise.all([
      fs.readFile(
        path.join(process.cwd(), "src/renderer-v2/src/lib/components/settings/settings-providers-editor.svelte"),
        "utf8",
      ),
      fs.readFile(path.join(process.cwd(), "src/renderer-v2/src/routes/+page.svelte"), "utf8"),
      fs.readFile(path.join(process.cwd(), "src/renderer-v2/src/routes/settings/capabilities/+page.svelte"), "utf8"),
    ]);

    expect(providerEditorSource).toContain("record?.models ?? {}");
    expect(mainPageSource).toContain("Object.values(provider.models ?? {})");
    expect(capabilityPageSource).toContain("Object.values(provider.models)");
    expect(capabilityPageSource).toContain("当前 provider 还没有模型");
  });
});
