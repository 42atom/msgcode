import fs from "node:fs";
import path from "node:path";
import { atomicWriteFile } from "../runtime/fs-atomic.js";
import {
  getMsgcodeCacheDir,
  getMsgcodeConfigDir,
} from "./config-root.js";

////// 用户配置真相文件

export type UserApiProviderId = "openai" | "minimax" | "deepseek";
export type UserLocalProviderId = "lmstudio" | "omlx";
export type UserProviderId = UserApiProviderId | UserLocalProviderId;
export type UserAgentLane = "api" | "local" | "tmux";
export type UserModelSlot = "text" | "vision" | "tts" | "asr" | "embedding";
export type UserTmuxClient = "codex" | "claude-code";

export interface UserProviderConnection {
  baseUrl?: string;
}

export interface UserProviderAuth {
  apiKey?: string;
}

export interface UserProviderRuntime {
  driver?: string;
  discovery?: string;
  anthropicBaseUrl?: string;
  timeoutMs?: number;
  maxTokens?: number;
  nativeApiEnabled?: boolean;
  supportsModelLifecycle?: boolean;
  modelsListPath?: string;
  modelsStatusPath?: string;
}

export interface ProviderModelRecord {
  id: string;
  label: string;
  enabled: boolean;
  discovered: boolean;
  capabilities?: Partial<Record<Exclude<UserModelSlot, "asr">, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  override?: Record<string, unknown>;
}

export interface UserProviderRecord {
  id: string;
  kind: "api" | "local";
  type: string;
  label: string;
  enabled: boolean;
  connection?: UserProviderConnection;
  auth?: UserProviderAuth;
  runtime?: UserProviderRuntime;
  models?: Record<string, ProviderModelRecord>;
}

export interface UserProvidersConfig {
  version: number;
  updatedAtMs: number;
  providers: Record<string, UserProviderRecord>;
}

export interface UserAgentDefaultSlot {
  provider?: string;
  model?: string;
}

export interface UserAgentDefaultBranch {
  provider?: string;
  slots?: Partial<Record<UserModelSlot, UserAgentDefaultSlot>>;
}

export interface UserAgentDefaultsConfig {
  version: number;
  updatedAtMs: number;
  activeLane: UserAgentLane;
  defaults: {
    api: UserAgentDefaultBranch;
    local: UserAgentDefaultBranch;
    tmux: {
      client?: UserTmuxClient;
    };
  };
  features?: {
    enableMcp?: boolean;
    ttsAutoMaxChars?: number;
    qwenTtsRefAudio?: string;
  };
}

export interface UserRuntimeGlobalConfig {
  version: number;
  updatedAtMs: number;
  workspace: {
    root?: string;
    defaultDir?: string;
  };
  transports: {
    enabled: string[];
    feishu?: {
      appId?: string;
      appSecret?: string;
      encryptKey?: string;
      allowAll?: boolean;
    };
  };
  security: {
    whitelist: {
      phones: string[];
      emails: string[];
    };
    owner: {
      onlyInGroup?: boolean;
      identifiers: string[];
      primaryIds: {
        imessage: string[];
        feishu: string[];
        telegram: string[];
        discord: string[];
      };
    };
  };
  supervisor: {
    enabled?: boolean;
    temperature?: number;
    maxTokens?: number;
  };
  logging: {
    level?: "debug" | "info" | "warn" | "error";
  };
  agent?: {
    systemPrompt?: string;
    systemPromptFile?: string;
  };
}

export interface ProviderCatalogCache {
  version: number;
  updatedAtMs: number;
  providers: Record<string, { models: Record<string, unknown>; lastDiscoveryMs: number }>;
}

export interface ResolvedApiProviderRuntime {
  providerId: UserApiProviderId;
  baseUrl: string;
  anthropicBaseUrl?: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  source: "json";
}

export interface ResolvedLocalProviderRuntime {
  providerId: UserLocalProviderId;
  baseUrl: string;
  apiKey?: string;
  model?: string;
  visionModel?: string;
  embeddingModel?: string;
  timeoutMs: number;
  maxTokens?: number;
  nativeApiEnabled: boolean;
  supportsModelLifecycle: boolean;
  modelsListPath: string;
  modelsStatusPath?: string;
  source: "json";
}

export interface ResolvedFeishuRuntime {
  appId: string;
  appSecret: string;
  encryptKey?: string;
  allowAll: boolean;
  source: "json";
}

export interface ResolvedRuntimeGlobalConfig {
  workspaceRoot?: string;
  defaultWorkspaceDir?: string;
  transports: string[];
  supervisorEnabled?: boolean;
  supervisorTemperature?: number;
  supervisorMaxTokens?: number;
  logLevel?: "debug" | "info" | "warn" | "error";
  agentSystemPrompt?: string;
  agentSystemPromptFile?: string;
}

const USER_CONFIG_VERSION = 1;
const PROVIDERS_FILE = "providers.json";
const AGENT_DEFAULTS_FILE = "agent_defaults.json";
const RUNTIME_GLOBAL_FILE = "runtime_global.json";
const PROVIDER_CATALOG_FILE = "provider_catalog.json";
const DEFAULT_LOCAL_TIMEOUT_MS = 120_000;

function getUserConfigPath(fileName: string, env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMsgcodeConfigDir(env), fileName);
}

function trimString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized || undefined;
}

function parsePositiveInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  const normalized = trimString(value);
  if (!normalized) {
    return undefined;
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return undefined;
  }
  return Math.floor(parsed);
}

function parseNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const normalized = trimString(value);
  if (!normalized) {
    return undefined;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = trimString(value)?.toLowerCase();
  if (!normalized) {
    return undefined;
  }
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  return undefined;
}

function parseCsv(value: unknown): string[] {
  const normalized = trimString(value);
  if (!normalized) {
    return [];
  }
  return normalized
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function readJsonObject<T>(filePath: string, label: string): T | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }

  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} 不是对象`);
  }
  return parsed as T;
}

function ensureParentDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function writeSecretFile(filePath: string, payload: unknown): Promise<void> {
  ensureParentDir(filePath);
  await atomicWriteFile(filePath, `${JSON.stringify(payload, null, 2)}\n`);
  fs.chmodSync(filePath, 0o600);
}

function getCurrentTimestamp(): number {
  return Date.now();
}

export function buildDefaultProvidersConfig(): UserProvidersConfig {
  return {
    version: USER_CONFIG_VERSION,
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
          timeoutMs: DEFAULT_LOCAL_TIMEOUT_MS,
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
          timeoutMs: DEFAULT_LOCAL_TIMEOUT_MS,
        },
        models: {},
      },
    },
  };
}

export function buildDefaultAgentDefaultsConfig(): UserAgentDefaultsConfig {
  return {
    version: USER_CONFIG_VERSION,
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
          vision: { model: "auto" },
          embedding: { model: "auto" },
        },
      },
      tmux: {
        client: "codex",
      },
    },
    features: {
      enableMcp: false,
      ttsAutoMaxChars: 240,
      qwenTtsRefAudio: "",
    },
  };
}

export function buildDefaultRuntimeGlobalConfig(): UserRuntimeGlobalConfig {
  return {
    version: USER_CONFIG_VERSION,
    updatedAtMs: 0,
    workspace: {
      root: undefined,
      defaultDir: "default",
    },
    transports: {
      enabled: ["feishu"],
      feishu: {
        appId: "",
        appSecret: "",
        encryptKey: "",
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
  };
}

export function buildDefaultProviderCatalogCache(): ProviderCatalogCache {
  return {
    version: USER_CONFIG_VERSION,
    updatedAtMs: 0,
    providers: {},
  };
}

export function getProvidersConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return getUserConfigPath(PROVIDERS_FILE, env);
}

export function getAgentDefaultsConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return getUserConfigPath(AGENT_DEFAULTS_FILE, env);
}

export function getRuntimeGlobalConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return getUserConfigPath(RUNTIME_GLOBAL_FILE, env);
}

export function getProviderCatalogCachePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(getMsgcodeCacheDir(env), PROVIDER_CATALOG_FILE);
}

function hasStructuredUserConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  return [
    getProvidersConfigPath(env),
    getAgentDefaultsConfigPath(env),
    getRuntimeGlobalConfigPath(env),
  ].some((filePath) => fs.existsSync(filePath));
}

export function hasStructuredUserConfigFiles(env: NodeJS.ProcessEnv = process.env): boolean {
  return hasStructuredUserConfig(env);
}

function buildMissingConfigError(filePath: string, label: string): Error {
  return new Error(`缺少 ${label}: ${filePath}`);
}

function assertStructuredConfigPresent(filePath: string, label: string, env: NodeJS.ProcessEnv = process.env): void {
  if (fs.existsSync(filePath)) {
    return;
  }
  throw buildMissingConfigError(filePath, label);
}

export function readProvidersConfig(env: NodeJS.ProcessEnv = process.env): UserProvidersConfig {
  const filePath = getProvidersConfigPath(env);
  assertStructuredConfigPresent(filePath, PROVIDERS_FILE, env);
  const parsed = readJsonObject<UserProvidersConfig>(filePath, PROVIDERS_FILE);
  if (!parsed) {
    throw buildMissingConfigError(filePath, PROVIDERS_FILE);
  }
  return parsed;
}

export function readAgentDefaultsConfig(env: NodeJS.ProcessEnv = process.env): UserAgentDefaultsConfig {
  const filePath = getAgentDefaultsConfigPath(env);
  assertStructuredConfigPresent(filePath, AGENT_DEFAULTS_FILE, env);
  const parsed = readJsonObject<UserAgentDefaultsConfig>(filePath, AGENT_DEFAULTS_FILE);
  if (!parsed) {
    throw buildMissingConfigError(filePath, AGENT_DEFAULTS_FILE);
  }
  return parsed;
}

export function readRuntimeGlobalConfig(env: NodeJS.ProcessEnv = process.env): UserRuntimeGlobalConfig {
  const filePath = getRuntimeGlobalConfigPath(env);
  assertStructuredConfigPresent(filePath, RUNTIME_GLOBAL_FILE, env);
  const parsed = readJsonObject<UserRuntimeGlobalConfig>(filePath, RUNTIME_GLOBAL_FILE);
  if (!parsed) {
    throw buildMissingConfigError(filePath, RUNTIME_GLOBAL_FILE);
  }
  return parsed;
}

export function readProviderCatalogCache(env: NodeJS.ProcessEnv = process.env): ProviderCatalogCache {
  const filePath = getProviderCatalogCachePath(env);
  const parsed = readJsonObject<ProviderCatalogCache>(filePath, PROVIDER_CATALOG_FILE);
  return parsed ?? buildDefaultProviderCatalogCache();
}

export async function writeProvidersConfig(
  next: UserProvidersConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  await writeSecretFile(getProvidersConfigPath(env), {
    ...next,
    version: USER_CONFIG_VERSION,
    updatedAtMs: getCurrentTimestamp(),
  } satisfies UserProvidersConfig);
}

export async function writeAgentDefaultsConfig(
  next: UserAgentDefaultsConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  await writeSecretFile(getAgentDefaultsConfigPath(env), {
    ...next,
    version: USER_CONFIG_VERSION,
    updatedAtMs: getCurrentTimestamp(),
  } satisfies UserAgentDefaultsConfig);
}

export async function writeRuntimeGlobalConfig(
  next: UserRuntimeGlobalConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  await writeSecretFile(getRuntimeGlobalConfigPath(env), {
    ...next,
    version: USER_CONFIG_VERSION,
    updatedAtMs: getCurrentTimestamp(),
  } satisfies UserRuntimeGlobalConfig);
}

export async function writeProviderCatalogCache(
  next: ProviderCatalogCache,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const filePath = getProviderCatalogCachePath(env);
  ensureParentDir(filePath);
  await atomicWriteFile(
    filePath,
    `${JSON.stringify(
      {
        ...next,
        version: USER_CONFIG_VERSION,
        updatedAtMs: getCurrentTimestamp(),
      } satisfies ProviderCatalogCache,
      null,
      2,
    )}\n`,
  );
}

function resolveProviderRecord(providerId: string, env: NodeJS.ProcessEnv = process.env): UserProviderRecord {
  const providers = readProvidersConfig(env);
  const record = providers.providers[providerId];
  if (!record) {
    throw new Error(`providers.json 缺少 provider: ${providerId}`);
  }
  return record;
}

function requireProviderString(
  value: string | undefined,
  fieldLabel: string,
  providerId: string,
): string {
  const normalized = trimString(value);
  if (!normalized) {
    throw new Error(`providers.json 缺少 ${providerId}.${fieldLabel}`);
  }
  return normalized;
}

function resolveAgentSlotModel(
  lane: "api" | "local",
  slot: UserModelSlot,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const defaults = readAgentDefaultsConfig(env);
  return trimString(defaults.defaults[lane].slots?.[slot]?.model);
}

export function resolveActiveAgentLane(env: NodeJS.ProcessEnv = process.env): UserAgentLane {
  const defaults = readAgentDefaultsConfig(env);
  const lane = defaults.activeLane;
  if (lane === "api" || lane === "local" || lane === "tmux") {
    return lane;
  }
  throw new Error("agent_defaults.json 缺少 activeLane");
}

export function resolveConfiguredApiProviderId(env: NodeJS.ProcessEnv = process.env): UserApiProviderId {
  const providerId = trimString(readAgentDefaultsConfig(env).defaults.api.provider);
  if (providerId === "openai" || providerId === "minimax" || providerId === "deepseek") {
    return providerId;
  }
  throw new Error("agent_defaults.json 缺少 defaults.api.provider");
}

export function resolveConfiguredLocalProviderId(env: NodeJS.ProcessEnv = process.env): UserLocalProviderId {
  const providerId = trimString(readAgentDefaultsConfig(env).defaults.local.provider);
  if (providerId === "lmstudio" || providerId === "omlx") {
    return providerId;
  }
  throw new Error("agent_defaults.json 缺少 defaults.local.provider");
}

export function resolveConfiguredTmuxClient(env: NodeJS.ProcessEnv = process.env): UserTmuxClient {
  const client = trimString(readAgentDefaultsConfig(env).defaults.tmux.client);
  if (client === "claude-code") {
    return "claude-code";
  }
  return "codex";
}

export function resolveGlobalAgentProvider(env: NodeJS.ProcessEnv = process.env): "agent-backend" | UserApiProviderId {
  const lane = resolveActiveAgentLane(env);
  if (lane === "api") {
    return resolveConfiguredApiProviderId(env);
  }
  return "agent-backend";
}

export function resolveApiProviderRuntime(
  providerId: UserApiProviderId | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedApiProviderRuntime {
  const resolvedProviderId = providerId || resolveConfiguredApiProviderId(env);
  const provider = resolveProviderRecord(resolvedProviderId, env);
  if (provider.kind !== "api") {
    throw new Error(`provider ${resolvedProviderId} 不是 api provider`);
  }

  return {
    providerId: resolvedProviderId,
    baseUrl: requireProviderString(provider.connection?.baseUrl, "connection.baseUrl", resolvedProviderId),
    anthropicBaseUrl: trimString(provider.runtime?.anthropicBaseUrl),
    apiKey: requireProviderString(provider.auth?.apiKey, "auth.apiKey", resolvedProviderId),
    model: resolveAgentSlotModel("api", "text", env),
    timeoutMs: parsePositiveInt(provider.runtime?.timeoutMs),
    source: "json",
  };
}

export function resolveLocalProviderRuntime(
  providerId: UserLocalProviderId | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedLocalProviderRuntime {
  const resolvedProviderId = providerId || resolveConfiguredLocalProviderId(env);
  const provider = resolveProviderRecord(resolvedProviderId, env);
  if (provider.kind !== "local") {
    throw new Error(`provider ${resolvedProviderId} 不是 local provider`);
  }

  return {
    providerId: resolvedProviderId,
    baseUrl: requireProviderString(provider.connection?.baseUrl, "connection.baseUrl", resolvedProviderId),
    apiKey: trimString(provider.auth?.apiKey),
    model: resolveAgentSlotModel("local", "text", env),
    visionModel: resolveAgentSlotModel("local", "vision", env),
    embeddingModel: resolveAgentSlotModel("local", "embedding", env),
    timeoutMs: parsePositiveInt(provider.runtime?.timeoutMs) ?? DEFAULT_LOCAL_TIMEOUT_MS,
    maxTokens: parsePositiveInt(provider.runtime?.maxTokens),
    nativeApiEnabled: provider.runtime?.nativeApiEnabled !== false,
    supportsModelLifecycle: provider.runtime?.supportsModelLifecycle !== false,
    modelsListPath: trimString(provider.runtime?.modelsListPath) || "/api/v1/models",
    modelsStatusPath: trimString(provider.runtime?.modelsStatusPath),
    source: "json",
  };
}

export function resolveLmstudioRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ResolvedLocalProviderRuntime {
  return resolveLocalProviderRuntime("lmstudio", env);
}

export function resolveRuntimeGlobalConfig(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedRuntimeGlobalConfig {
  const runtimeGlobal = readRuntimeGlobalConfig(env);
  return {
    workspaceRoot: trimString(runtimeGlobal.workspace.root),
    defaultWorkspaceDir: trimString(runtimeGlobal.workspace.defaultDir),
    transports: (runtimeGlobal.transports.enabled || []).map((item) => String(item).trim()).filter(Boolean),
    supervisorEnabled: parseBoolean(runtimeGlobal.supervisor.enabled),
    supervisorTemperature: parseNumber(runtimeGlobal.supervisor.temperature),
    supervisorMaxTokens: parsePositiveInt(runtimeGlobal.supervisor.maxTokens),
    logLevel: runtimeGlobal.logging.level,
    agentSystemPrompt: trimString(runtimeGlobal.agent?.systemPrompt),
    agentSystemPromptFile: trimString(runtimeGlobal.agent?.systemPromptFile),
  };
}

export function resolveFeishuRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedFeishuRuntime {
  const runtimeGlobal = readRuntimeGlobalConfig(env);
  const feishu = runtimeGlobal.transports.feishu;
  if (!feishu) {
    throw new Error("runtime_global.json 缺少 transports.feishu");
  }
  return {
    appId: requireProviderString(feishu.appId, "transports.feishu.appId", "runtime_global"),
    appSecret: requireProviderString(feishu.appSecret, "transports.feishu.appSecret", "runtime_global"),
    encryptKey: trimString(feishu.encryptKey),
    allowAll: parseBoolean(feishu.allowAll) ?? false,
    source: "json",
  };
}

export function resolveWhitelistConfig(
  env: NodeJS.ProcessEnv = process.env,
): { phones: string[]; emails: string[] } {
  const runtimeGlobal = readRuntimeGlobalConfig(env);
  return {
    phones: [...(runtimeGlobal.security.whitelist.phones || [])],
    emails: [...(runtimeGlobal.security.whitelist.emails || [])],
  };
}

export function resolveOwnerConfig(
  env: NodeJS.ProcessEnv = process.env,
): {
  ownerOnlyInGroup: boolean;
  ownerIdentifiers: string[];
  primaryOwnerIds: {
    imessage: string[];
    feishu: string[];
    telegram: string[];
    discord: string[];
  };
} {
  const runtimeGlobal = readRuntimeGlobalConfig(env);
  return {
    ownerOnlyInGroup: parseBoolean(runtimeGlobal.security.owner.onlyInGroup) ?? false,
    ownerIdentifiers: [...(runtimeGlobal.security.owner.identifiers || [])],
    primaryOwnerIds: {
      imessage: [...(runtimeGlobal.security.owner.primaryIds.imessage || [])],
      feishu: [...(runtimeGlobal.security.owner.primaryIds.feishu || [])],
      telegram: [...(runtimeGlobal.security.owner.primaryIds.telegram || [])],
      discord: [...(runtimeGlobal.security.owner.primaryIds.discord || [])],
    },
  };
}

export function resolveAgentFeatures(
  env: NodeJS.ProcessEnv = process.env,
): { enableMcp: boolean; ttsAutoMaxChars: number; qwenTtsRefAudio?: string } {
  const features = readAgentDefaultsConfig(env).features;
  return {
    enableMcp: parseBoolean(features?.enableMcp) ?? false,
    ttsAutoMaxChars: parsePositiveInt(features?.ttsAutoMaxChars) ?? 240,
    qwenTtsRefAudio: trimString(features?.qwenTtsRefAudio),
  };
}
