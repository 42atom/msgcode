import {
  getProvidersConfigPath,
  readProvidersConfig,
  writeProvidersConfig,
  type ProviderModelRecord,
  type UserProviderRecord,
  type UserProvidersConfig,
} from "./user-config.js";

export type ProviderKind = "api" | "local";
export type ProviderCapabilityKey = "text" | "vision" | "tts" | "embedding";
export type ProviderRecord = UserProviderRecord;
export type ProviderRegistry = UserProvidersConfig;

//// providers.json facade

export function getProviderRegistryPath(): string {
  return getProvidersConfigPath();
}

export function buildDefaultProviderRegistry(): ProviderRegistry {
  return {
    version: 1,
    updatedAtMs: 0,
    providers: {
      openai: {
        id: "openai",
        kind: "api",
        type: "openai",
        label: "OpenAI",
        enabled: false,
        connection: {
          baseUrl: "https://api.openai.com/v1",
        },
        auth: {
          apiKey: "",
        },
        models: {},
      },
      minimax: {
        id: "minimax",
        kind: "api",
        type: "minimax",
        label: "MiniMax",
        enabled: true,
        connection: {
          baseUrl: "https://api.minimax.chat",
        },
        auth: {
          apiKey: "",
        },
        runtime: {
          anthropicBaseUrl: "https://api.minimax.io/anthropic",
        },
        models: {},
      },
      deepseek: {
        id: "deepseek",
        kind: "api",
        type: "deepseek",
        label: "DeepSeek",
        enabled: false,
        connection: {
          baseUrl: "https://api.deepseek.com",
        },
        auth: {
          apiKey: "",
        },
        models: {},
      },
      lmstudio: {
        id: "lmstudio",
        kind: "local",
        type: "lmstudio",
        label: "LM Studio",
        enabled: true,
        connection: {
          baseUrl: "http://127.0.0.1:1234",
        },
        auth: {
          apiKey: "",
        },
        runtime: {
          driver: "openai-compatible",
          discovery: "http",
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
        connection: {
          baseUrl: "http://127.0.0.1:8000",
        },
        auth: {
          apiKey: "",
        },
        runtime: {
          driver: "openai-compatible",
          discovery: "http",
          nativeApiEnabled: false,
          supportsModelLifecycle: false,
          modelsListPath: "/v1/models",
          modelsStatusPath: "/v1/models/status",
          timeoutMs: 120000,
        },
        models: {},
      },
    },
  };
}

export async function readProviderRegistry(): Promise<ProviderRegistry> {
  return readProvidersConfig();
}

export async function writeProviderRegistry(registry: ProviderRegistry): Promise<void> {
  await writeProvidersConfig(registry);
}

export type { ProviderModelRecord };
