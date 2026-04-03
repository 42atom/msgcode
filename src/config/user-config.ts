import fs from "node:fs";
import path from "node:path";
import { atomicWriteFile } from "../runtime/fs-atomic.js";
import {
  getMsgcodeCacheDir,
  getMsgcodeConfigDir,
} from "./config-root.js";
import {
  getProviderCatalogEntry,
  listProviderCatalogModelSeeds,
  resolveProviderChatCompletionsPath,
  resolveProviderDefaultFallbackModel,
  resolveProviderModelsListPath,
  type ProviderCatalogEntry,
  type ProviderKind,
  type ProviderProtocol,
} from "./provider-catalog.js";

////// 用户配置真相文件

export type UserApiProviderId = string;
export type UserLocalProviderId = string;
export type UserProviderId = UserApiProviderId | UserLocalProviderId;
export type UserAgentLane = "api" | "local" | "tmux";
export type UserModelSlot = "text" | "vision" | "tts" | "asr" | "embedding";
export type UserTmuxClient = "codex" | "claude-code";
export type UserCapabilityPreferenceId = "brain" | "vision" | "tts" | "asr";

export interface ProviderModelRecord {
  id: string;
  name: string;
  enabled: boolean;
  discovered: boolean;
  capabilities?: Partial<Record<Exclude<UserModelSlot, "asr">, boolean>>;
  contextWindow?: number;
  maxOutputTokens?: number;
  override?: Record<string, unknown>;
}

export interface UserProviderKeyRecord {
  id: string;
  label: string;
  apiKey: string;
  enabled: boolean;
}

export interface UserProviderRecord {
  id: string;
  name: string;
  kind: ProviderKind;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeys: UserProviderKeyRecord[];
  enabled: boolean;
  fallbackTextModel?: string;
  models: Record<string, ProviderModelRecord>;
}

export interface UserProvidersConfig {
  version: number;
  updatedAtMs: number;
  providers: Record<string, UserProviderRecord>;
}

export interface UserAgentDefaultBranch {
  provider?: string;
  slots?: Partial<Record<UserModelSlot, { provider?: string; model?: string }>>;
}

export interface UserCapabilityCandidateRecord {
  providerId: string;
  modelId: string;
  enabled: boolean;
}

export interface UserCapabilityPreferenceRecord {
  candidates: UserCapabilityCandidateRecord[];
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
  capabilities?: Partial<Record<UserCapabilityPreferenceId, UserCapabilityPreferenceRecord>>;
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
  providerId: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  apiKeys: UserProviderKeyRecord[];
  activeApiKeyId?: string;
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  chatCompletionsPath: string;
  modelsListPath: string;
  source: "json";
}

export interface ResolvedLocalProviderRuntime {
  providerId: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeys: UserProviderKeyRecord[];
  activeApiKeyId?: string;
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

function slugifyProviderKeyId(value: unknown, fallback: string): string {
  const normalized = trimString(value)
    ?.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || fallback;
}

function normalizeProviderKeyRecord(
  providerId: string,
  value: unknown,
  index: number,
): UserProviderKeyRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`providers.${providerId}.apiKeys[${index}] 必须是对象`);
  }
  const record = value as Record<string, unknown>;
  const fallbackId = `key-${index + 1}`;
  return {
    id: slugifyProviderKeyId(record.id, fallbackId),
    label: trimString(record.label) ?? `Key ${index + 1}`,
    apiKey: typeof record.apiKey === "string" ? record.apiKey.trim() : "",
    enabled: parseBoolean(record.enabled) ?? true,
  };
}

function buildLegacyProviderKeys(apiKey: unknown): UserProviderKeyRecord[] {
  const normalized = trimString(apiKey);
  if (!normalized) {
    return [];
  }
  return [
    {
      id: "key-1",
      label: "Primary Key",
      apiKey: normalized,
      enabled: true,
    },
  ];
}

function normalizeProviderApiKeys(
  providerId: string,
  value: unknown,
  legacyApiKey?: unknown,
): UserProviderKeyRecord[] {
  if (Array.isArray(value)) {
    return value.map((entry, index) => normalizeProviderKeyRecord(providerId, entry, index));
  }
  if (typeof value === "undefined") {
    return buildLegacyProviderKeys(legacyApiKey);
  }
  throw new Error(`providers.${providerId}.apiKeys 必须是数组`);
}

function normalizeProviderRecordShape(
  providerId: string,
  value: unknown,
): UserProviderRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`providers.${providerId} 必须是对象`);
  }
  const record = value as Record<string, unknown>;
  return {
    id: trimString(record.id) ?? providerId,
    name: trimString(record.name) ?? providerId,
    kind: record.kind as ProviderKind,
    protocol: record.protocol as ProviderProtocol,
    baseUrl: typeof record.baseUrl === "string" ? record.baseUrl.trim() : "",
    apiKeys: normalizeProviderApiKeys(providerId, record.apiKeys, record.apiKey),
    enabled: parseBoolean(record.enabled) ?? false,
    fallbackTextModel: trimString(record.fallbackTextModel),
    models: (record.models && typeof record.models === "object" && !Array.isArray(record.models))
      ? record.models as Record<string, ProviderModelRecord>
      : {},
  };
}

function normalizeProvidersConfigShape(parsed: UserProvidersConfig | Record<string, unknown>): UserProvidersConfig {
  const providersRecord = (parsed as { providers?: unknown }).providers;
  if (!providersRecord || typeof providersRecord !== "object" || Array.isArray(providersRecord)) {
    throw new Error(`${PROVIDERS_FILE} 缺少 providers`);
  }

  const providers = Object.entries(providersRecord as Record<string, unknown>)
    .reduce<Record<string, UserProviderRecord>>((acc, [providerId, value]) => {
      acc[providerId] = normalizeProviderRecordShape(providerId, value);
      return acc;
    }, {});

  return {
    version: parsePositiveInt((parsed as { version?: unknown }).version) ?? USER_CONFIG_VERSION,
    updatedAtMs: parsePositiveInt((parsed as { updatedAtMs?: unknown }).updatedAtMs) ?? 0,
    providers,
  };
}

function normalizeCapabilityCandidateRecord(
  capabilityId: UserCapabilityPreferenceId,
  value: unknown,
  index: number,
): UserCapabilityCandidateRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`capabilities.${capabilityId}.candidates[${index}] 必须是对象`);
  }
  const record = value as Record<string, unknown>;
  const providerId = trimString(record.providerId);
  if (!providerId) {
    throw new Error(`capabilities.${capabilityId}.candidates[${index}] 缺少 providerId`);
  }
  const modelId = trimString(record.modelId);
  if (!modelId) {
    throw new Error(`capabilities.${capabilityId}.candidates[${index}] 缺少 modelId`);
  }
  return {
    providerId,
    modelId,
    enabled: parseBoolean(record.enabled) ?? true,
  };
}

function normalizeCapabilityPreferenceRecord(
  capabilityId: UserCapabilityPreferenceId,
  value: unknown,
): UserCapabilityPreferenceRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`capabilities.${capabilityId} 必须是对象`);
  }
  const record = value as Record<string, unknown>;
  const rawCandidates = record.candidates;
  if (!Array.isArray(rawCandidates)) {
    throw new Error(`capabilities.${capabilityId}.candidates 必须是数组`);
  }

  const seen = new Set<string>();
  const candidates = rawCandidates.map((entry, index) => {
    const normalized = normalizeCapabilityCandidateRecord(capabilityId, entry, index);
    const dedupeKey = `${normalized.providerId}::${normalized.modelId}`;
    if (seen.has(dedupeKey)) {
      throw new Error(`capabilities.${capabilityId}.candidates 存在重复候选: ${normalized.providerId}/${normalized.modelId}`);
    }
    seen.add(dedupeKey);
    return normalized;
  });

  return { candidates };
}

function buildDefaultCapabilityPreferences(): Record<UserCapabilityPreferenceId, UserCapabilityPreferenceRecord> {
  return {
    brain: { candidates: [] },
    vision: { candidates: [] },
    tts: { candidates: [] },
    asr: { candidates: [] },
  };
}

function normalizeAgentDefaultsConfigShape(
  parsed: UserAgentDefaultsConfig | Record<string, unknown>,
): UserAgentDefaultsConfig {
  const defaultsRecord = (parsed as { defaults?: unknown }).defaults;
  if (!defaultsRecord || typeof defaultsRecord !== "object" || Array.isArray(defaultsRecord)) {
    throw new Error(`${AGENT_DEFAULTS_FILE} 缺少 defaults`);
  }

  const defaults = defaultsRecord as Record<string, unknown>;
  const apiDefaults = (defaults.api && typeof defaults.api === "object" && !Array.isArray(defaults.api))
    ? defaults.api as Record<string, unknown>
    : {};
  const localDefaults = (defaults.local && typeof defaults.local === "object" && !Array.isArray(defaults.local))
    ? defaults.local as Record<string, unknown>
    : {};
  const tmuxDefaults = (defaults.tmux && typeof defaults.tmux === "object" && !Array.isArray(defaults.tmux))
    ? defaults.tmux as Record<string, unknown>
    : {};

  const rawCapabilities = (parsed as { capabilities?: unknown }).capabilities;
  const nextCapabilities = buildDefaultCapabilityPreferences();
  if (rawCapabilities && typeof rawCapabilities === "object" && !Array.isArray(rawCapabilities)) {
    for (const capabilityId of ["brain", "vision", "tts", "asr"] as const) {
      const rawValue = (rawCapabilities as Record<string, unknown>)[capabilityId];
      if (typeof rawValue === "undefined") {
        continue;
      }
      nextCapabilities[capabilityId] = normalizeCapabilityPreferenceRecord(capabilityId, rawValue);
    }
  } else if (typeof rawCapabilities !== "undefined") {
    throw new Error(`${AGENT_DEFAULTS_FILE}.capabilities 必须是对象`);
  }

  return {
    version: parsePositiveInt((parsed as { version?: unknown }).version) ?? USER_CONFIG_VERSION,
    updatedAtMs: parsePositiveInt((parsed as { updatedAtMs?: unknown }).updatedAtMs) ?? 0,
    activeLane: (trimString((parsed as { activeLane?: unknown }).activeLane) as UserAgentLane | undefined) ?? "api",
    defaults: {
      api: {
        provider: trimString(apiDefaults.provider) ?? "minimax",
        slots: typeof apiDefaults.slots === "object" && apiDefaults.slots && !Array.isArray(apiDefaults.slots)
          ? apiDefaults.slots as UserAgentDefaultBranch["slots"]
          : undefined,
      },
      local: {
        provider: trimString(localDefaults.provider) ?? "lmstudio",
        slots: typeof localDefaults.slots === "object" && localDefaults.slots && !Array.isArray(localDefaults.slots)
          ? localDefaults.slots as UserAgentDefaultBranch["slots"]
          : undefined,
      },
      tmux: {
        client: trimString(tmuxDefaults.client) as UserTmuxClient | undefined ?? "codex",
      },
    },
    features: {
      enableMcp: parseBoolean((parsed as { features?: Record<string, unknown> }).features?.enableMcp) ?? false,
      ttsAutoMaxChars: parsePositiveInt((parsed as { features?: Record<string, unknown> }).features?.ttsAutoMaxChars) ?? 240,
      qwenTtsRefAudio: trimString((parsed as { features?: Record<string, unknown> }).features?.qwenTtsRefAudio) ?? "",
    },
    capabilities: nextCapabilities,
  };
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

export function buildSeedProviderModels(providerId: string): Record<string, ProviderModelRecord> {
  return listProviderCatalogModelSeeds(providerId)
    .reduce<Record<string, ProviderModelRecord>>((models, seed) => {
      const modelId = seed.id.trim();
      if (!modelId) {
        return models;
      }
      models[modelId] = {
        id: modelId,
        name: seed.name?.trim() || modelId,
        enabled: true,
        discovered: false,
      };
      return models;
    }, {});
}

function buildProviderRecordFromCatalog(entry: ProviderCatalogEntry): UserProviderRecord {
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    protocol: entry.protocol,
    baseUrl: entry.baseUrl,
    apiKeys: [],
    enabled: entry.id === "minimax" || entry.id === "lmstudio",
    fallbackTextModel: resolveProviderDefaultFallbackModel({
      providerId: entry.id,
      kind: entry.kind,
    }),
    models: buildSeedProviderModels(entry.id),
  };
}

export function buildDefaultProvidersConfig(): UserProvidersConfig {
  const builtins = [
    "minimax",
    "lmstudio",
  ]
    .map((providerId) => {
      const entry = getProviderCatalogEntry(providerId);
      if (!entry) {
        throw new Error(`provider catalog 缺少 ${providerId}`);
      }
      return entry;
    })
    .reduce<Record<string, UserProviderRecord>>((providers, entry) => {
      providers[entry.id] = buildProviderRecordFromCatalog(entry);
      return providers;
    }, {});

  return {
    version: USER_CONFIG_VERSION,
    updatedAtMs: 0,
    providers: builtins,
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
      },
      local: {
        provider: "lmstudio",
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
    capabilities: buildDefaultCapabilityPreferences(),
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
      enabled: [],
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

function isLocalProviderAlias(providerId: string): boolean {
  return [
    "agent-backend",
    "local-openai",
    "llama",
    "claude",
    "none",
  ].includes(providerId);
}

export function readProvidersConfig(env: NodeJS.ProcessEnv = process.env): UserProvidersConfig {
  const filePath = getProvidersConfigPath(env);
  assertStructuredConfigPresent(filePath, PROVIDERS_FILE, env);
  const parsed = readJsonObject<Record<string, unknown>>(filePath, PROVIDERS_FILE);
  if (!parsed) {
    throw buildMissingConfigError(filePath, PROVIDERS_FILE);
  }
  return normalizeProvidersConfigShape(parsed);
}

export function readAgentDefaultsConfig(env: NodeJS.ProcessEnv = process.env): UserAgentDefaultsConfig {
  const filePath = getAgentDefaultsConfigPath(env);
  assertStructuredConfigPresent(filePath, AGENT_DEFAULTS_FILE, env);
  const parsed = readJsonObject<Record<string, unknown>>(filePath, AGENT_DEFAULTS_FILE);
  if (!parsed) {
    throw buildMissingConfigError(filePath, AGENT_DEFAULTS_FILE);
  }
  return normalizeAgentDefaultsConfigShape(parsed);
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
  const normalized = normalizeProvidersConfigShape(next as unknown as Record<string, unknown>);
  await writeSecretFile(getProvidersConfigPath(env), {
    ...normalized,
    version: USER_CONFIG_VERSION,
    updatedAtMs: getCurrentTimestamp(),
  } satisfies UserProvidersConfig);
}

export async function writeAgentDefaultsConfig(
  next: UserAgentDefaultsConfig,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const normalized = normalizeAgentDefaultsConfigShape(next as unknown as Record<string, unknown>);
  await writeSecretFile(getAgentDefaultsConfigPath(env), {
    ...normalized,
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

export function findProviderRecord(
  providerId: string,
  env: NodeJS.ProcessEnv = process.env,
): UserProviderRecord | undefined {
  const normalized = trimString(providerId);
  if (!normalized) {
    return undefined;
  }
  return readProvidersConfig(env).providers[normalized];
}

export function resolveProviderRecord(
  providerId: string,
  env: NodeJS.ProcessEnv = process.env,
): UserProviderRecord {
  const normalized = trimString(providerId);
  if (!normalized) {
    throw new Error("providers.json 缺少 provider id");
  }
  const record = findProviderRecord(normalized, env);
  if (!record) {
    throw new Error(`providers.json 缺少 provider: ${normalized}`);
  }
  return record;
}

export function resolveActiveAgentProviderId(env: NodeJS.ProcessEnv = process.env): UserProviderId {
  const lane = resolveActiveAgentLane(env);
  if (lane === "api") {
    return resolveConfiguredApiProviderId(env);
  }
  return resolveConfiguredLocalProviderId(env);
}

export function resolveRuntimeProviderRecord(
  rawProvider?: string,
  env: NodeJS.ProcessEnv = process.env,
): UserProviderRecord {
  const normalized = trimString(rawProvider)?.toLowerCase();
  if (!normalized) {
    return resolveProviderRecord(resolveActiveAgentProviderId(env), env);
  }
  if (isLocalProviderAlias(normalized)) {
    return resolveProviderRecord(resolveConfiguredLocalProviderId(env), env);
  }
  return resolveProviderRecord(normalized, env);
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

function resolveProviderTimeoutMs(provider: UserProviderRecord): number | undefined {
  return provider.kind === "local" ? DEFAULT_LOCAL_TIMEOUT_MS : undefined;
}

function resolveProviderFallbackModel(provider: UserProviderRecord): string | undefined {
  return trimString(provider.fallbackTextModel);
}

export function resolveUsableProviderApiKeys(provider: UserProviderRecord): UserProviderKeyRecord[] {
  return (provider.apiKeys ?? []).filter((entry) => entry.enabled !== false && Boolean(trimString(entry.apiKey)));
}

export function resolvePrimaryProviderApiKey(provider: UserProviderRecord): UserProviderKeyRecord | undefined {
  return resolveUsableProviderApiKeys(provider)[0];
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
  if (providerId) {
    return providerId;
  }
  throw new Error("agent_defaults.json 缺少 defaults.api.provider");
}

export function resolveConfiguredLocalProviderId(env: NodeJS.ProcessEnv = process.env): UserLocalProviderId {
  const providerId = trimString(readAgentDefaultsConfig(env).defaults.local.provider);
  if (providerId) {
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
  const activeKey = resolvePrimaryProviderApiKey(provider);
  if (!activeKey) {
    throw new Error(`providers.json 缺少 ${resolvedProviderId}.apiKeys`);
  }

  return {
    providerId: resolvedProviderId,
    baseUrl: requireProviderString(provider.baseUrl, "baseUrl", resolvedProviderId),
    protocol: provider.protocol,
    apiKeys: provider.apiKeys ?? [],
    activeApiKeyId: activeKey.id,
    apiKey: requireProviderString(activeKey.apiKey, "apiKeys", resolvedProviderId),
    model: resolveProviderFallbackModel(provider),
    timeoutMs: resolveProviderTimeoutMs(provider),
    chatCompletionsPath: resolveProviderChatCompletionsPath({
      kind: provider.kind,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
    }),
    modelsListPath: resolveProviderModelsListPath({
      providerId: provider.id,
      kind: provider.kind,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
    }),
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
  const activeKey = resolvePrimaryProviderApiKey(provider);

  return {
    providerId: resolvedProviderId,
    protocol: provider.protocol,
    baseUrl: requireProviderString(provider.baseUrl, "baseUrl", resolvedProviderId),
    apiKeys: provider.apiKeys ?? [],
    activeApiKeyId: activeKey?.id,
    apiKey: trimString(activeKey?.apiKey),
    model: resolveProviderFallbackModel(provider),
    visionModel: "auto",
    embeddingModel: "auto",
    timeoutMs: resolveProviderTimeoutMs(provider) ?? DEFAULT_LOCAL_TIMEOUT_MS,
    nativeApiEnabled: true,
    supportsModelLifecycle: provider.id === "lmstudio",
    modelsListPath: resolveProviderModelsListPath({
      providerId: provider.id,
      kind: provider.kind,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
    }),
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
