import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { getMsgcodeConfigDir } from "./config-root.js";
import { ensureEnvBootstrapped } from "./env-bootstrap.js";
import { readLmstudioEnvConfig } from "./lmstudio-env.js";
import { resolveConfiguredLocalBackendId } from "../local-backend/registry.js";
import { atomicWriteFile } from "../runtime/fs-atomic.js";

export type ProviderKind = "api" | "local";
export type ProviderCapabilityKey = "text" | "vision" | "tts" | "embedding";

export interface ProviderModelOverride {
  capabilities?: Partial<Record<ProviderCapabilityKey, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  providerOptions?: Record<string, unknown>;
}

export interface ProviderModelRecord {
  id: string;
  label: string;
  enabled: boolean;
  discovered: boolean;
  capabilities?: Partial<Record<ProviderCapabilityKey, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  override?: ProviderModelOverride;
}

export interface ProviderRecord {
  id: string;
  label: string;
  kind: ProviderKind;
  driver: string;
  enabled: boolean;
  baseUrl?: string;
  apiKeyRef?: string;
  models: Record<string, ProviderModelRecord>;
}

export interface ProviderRegistry {
  version: number;
  updatedAtMs: number;
  providers: Record<string, ProviderRecord>;
}

const PROVIDER_REGISTRY_VERSION = 1;

export function getProviderRegistryPath(): string {
  ensureEnvBootstrapped();
  return path.join(getMsgcodeConfigDir(), "providers.json");
}

function createDefaultProviderRegistry(): ProviderRegistry {
  ensureEnvBootstrapped();
  const localBackendId = resolveConfiguredLocalBackendId();
  const lmstudioEnv = readLmstudioEnvConfig();

  return {
    version: PROVIDER_REGISTRY_VERSION,
    updatedAtMs: 0,
    providers: {
      lmstudio: {
        id: "lmstudio",
        label: "LM Studio",
        kind: "local",
        driver: "openai-compatible",
        enabled: localBackendId === "lmstudio",
        baseUrl: lmstudioEnv.baseUrl || "http://127.0.0.1:1234",
        apiKeyRef: "env:LMSTUDIO_API_KEY",
        models: {},
      },
      omlx: {
        id: "omlx",
        label: "OMLX",
        kind: "local",
        driver: "openai-compatible",
        enabled: localBackendId === "omlx",
        baseUrl: process.env.OMLX_BASE_URL || process.env.AGENT_BASE_URL || "http://127.0.0.1:8000",
        apiKeyRef: "env:OMLX_API_KEY",
        models: {},
      },
      openai: {
        id: "openai",
        label: "OpenAI",
        kind: "api",
        driver: "openai",
        enabled: true,
        baseUrl: process.env.OPENAI_BASE_URL || process.env.AGENT_BASE_URL || "https://api.openai.com",
        apiKeyRef: "env:OPENAI_API_KEY",
        models: {},
      },
      minimax: {
        id: "minimax",
        label: "MiniMax",
        kind: "api",
        driver: "minimax",
        enabled: true,
        baseUrl: process.env.MINIMAX_BASE_URL || process.env.AGENT_BASE_URL || "https://api.minimax.chat",
        apiKeyRef: "env:MINIMAX_API_KEY",
        models: {},
      },
      deepseek: {
        id: "deepseek",
        label: "DeepSeek",
        kind: "api",
        driver: "openai-compatible",
        enabled: true,
        baseUrl: process.env.DEEPSEEK_BASE_URL || process.env.AGENT_BASE_URL || "https://api.deepseek.com",
        apiKeyRef: "env:DEEPSEEK_API_KEY",
        models: {},
      },
    },
  };
}

export function buildDefaultProviderRegistry(): ProviderRegistry {
  return createDefaultProviderRegistry();
}

export async function readProviderRegistry(): Promise<ProviderRegistry> {
  const registryPath = getProviderRegistryPath();
  if (!existsSync(registryPath)) {
    return createDefaultProviderRegistry();
  }

  const content = await readFile(registryPath, "utf-8");
  const parsed = JSON.parse(content);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("providers.json 不是对象");
  }

  return parsed as ProviderRegistry;
}

export async function writeProviderRegistry(registry: ProviderRegistry): Promise<void> {
  const registryPath = getProviderRegistryPath();
  const configDir = path.dirname(registryPath);
  if (!existsSync(configDir)) {
    await mkdir(configDir, { recursive: true });
  }

  await atomicWriteFile(
    registryPath,
    JSON.stringify(
      {
        ...registry,
        version: PROVIDER_REGISTRY_VERSION,
        updatedAtMs: Date.now(),
      } satisfies ProviderRegistry,
      null,
      2,
    ),
  );
}
