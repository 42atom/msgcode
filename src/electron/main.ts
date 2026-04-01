import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import type { BrowserWindow, WebContents } from "electron";
import { resolveRuntimeEntry } from "../runtime/runtime-entry.js";
import { buildMissingWorkspaceError } from "../cli/appliance-common.js";
import { createEnvelope, getWorkspacePath } from "../cli/command-runner.js";
import {
  getProviderCatalogEntry,
  resolveProviderDefaultFallbackModel,
  resolveProviderModelsListPath,
  type ProviderProtocol,
} from "../config/provider-catalog.js";
import {
  getSettingsPath,
  patchSettings,
  type Settings,
} from "../config/settings.js";
import {
  buildDefaultAgentDefaultsConfig,
  buildDefaultProvidersConfig,
  getAgentDefaultsConfigPath,
  getProvidersConfigPath,
  readAgentDefaultsConfig,
  readProvidersConfig,
  writeProvidersConfig,
  writeAgentDefaultsConfig,
  type UserAgentDefaultsConfig,
  type UserProviderRecord,
  type UserProvidersConfig,
} from "../config/user-config.js";
import { getMsgcodeConfigDir } from "../config/config-root.js";
import { probeRuntimeProvider, type RuntimeProviderProbeResult } from "../capabilities.js";
import {
  DEFAULT_WORKSPACE_CONFIG,
  getBranchProvider,
  readWorkspaceConfigStrict,
  saveWorkspaceConfig,
  WorkspaceConfigMutationError,
  type WorkspaceConfig,
} from "../config/workspace.js";
import {
  DEFAULT_WORKSPACE_DIRNAME,
  getWorkspaceRootFromEnvOrDefault,
} from "../config/workspace-root.js";
import type { Diagnostic } from "../memory/types.js";
import {
  buildThreadSurfaceCliArgs,
  getCreateThreadChannel,
  getCreateWorkspaceChannel,
  getOpenSettingsWindowChannel,
  getPatchGlobalSettingsChannel,
  getProbeSettingsProviderChannel,
  getPatchSettingsProvidersChannel,
  getPatchWorkspaceSettingsChannel,
  getReadWorkspaceSettingsChannel,
  getSendThreadInputChannel,
  getShowPathInFinderChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getThreadSurfaceReadChannel,
  getThreadUpdateChannel,
  type PatchGlobalSettingsRequest,
  type ProbeSettingsProviderRequest,
  type PatchSettingsProvidersRequest,
  type PatchWorkspaceSettingsRequest,
  type CreateThreadRequest,
  type CreateWorkspaceRequest,
  type OpenSettingsWindowRequest,
  type ReadWorkspaceSettingsRequest,
  type ThreadSurfaceRunCommandRequest,
  type SendThreadInputRequest,
  type ShowPathInFinderRequest,
  type SetWorkspaceMemoryEnabledRequest,
} from "./thread-surface-bridge.js";
import type { PersistedThreadInput } from "../runtime/thread-input.js";
import { readSettingsGlobalSurface } from "../runtime/settings-global-surface.js";

export interface ElectronRuntimePaths {
  preloadPath: string;
}

export function resolveElectronRuntimePaths(entryModuleUrl: string): ElectronRuntimePaths {
  const runtimeDir = path.dirname(fileURLToPath(entryModuleUrl));
  return {
    preloadPath: path.join(runtimeDir, "preload.cjs"),
  };
}

export function resolveRendererV2BuildPath(entryModuleUrl: string): string {
  const runtimeDir = path.dirname(fileURLToPath(entryModuleUrl));
  return path.join(runtimeDir, "..", "renderer-v2", "build", "index.html");
}

export function buildElectronWebPreferences(preloadPath: string): {
  preload: string;
  contextIsolation: true;
  nodeIntegration: false;
  sandbox: false;
} {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
  };
}

export function buildMainWindowChromeOptions(platform: NodeJS.Platform = process.platform): {
  backgroundColor: string;
  titleBarStyle?: "hiddenInset";
} {
  if (platform === "darwin") {
    return {
      backgroundColor: "#f3f4f6",
      titleBarStyle: "hiddenInset",
    };
  }

  return {
    backgroundColor: "#f3f4f6",
  };
}

export function normalizeSettingsWindowRoute(route?: string): "/settings" | "/settings/workspace" {
  if (route === "/settings/workspace") {
    return route;
  }
  return "/settings";
}

export function resolveElectronRemoteDebugPort(env: NodeJS.ProcessEnv = process.env): string | null {
  const port = env.MSGCODE_ELECTRON_REMOTE_DEBUG_PORT?.trim();
  return port ? port : null;
}

function resolveExecutableOverride(label: string, value: string | undefined): string | null {
  const normalized = value?.trim();
  if (!normalized) {
    return null;
  }

  if (!path.isAbsolute(normalized) && !normalized.startsWith(".") && !normalized.includes(path.sep)) {
    return normalized;
  }

  const resolved = path.resolve(normalized);
  if (!existsSync(resolved)) {
    throw new Error(`Missing ${label}: ${resolved}`);
  }
  return resolved;
}

export function resolveElectronCliNodePath(options: {
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  isElectron?: boolean;
} = {}): string {
  const env = options.env ?? process.env;
  const explicitNode = resolveExecutableOverride("MSGCODE_NODE_PATH", env.MSGCODE_NODE_PATH);
  if (explicitNode) {
    return explicitNode;
  }

  const npmNodeExecPath = resolveExecutableOverride("npm_node_execpath", env.npm_node_execpath);
  if (npmNodeExecPath) {
    return npmNodeExecPath;
  }

  const runtimeRoot = env.MSGCODE_RUNTIME_ROOT?.trim();
  if (runtimeRoot) {
    const bundledNodePath = path.resolve(runtimeRoot, "node", "bin", "node");
    if (existsSync(bundledNodePath)) {
      return bundledNodePath;
    }
  }

  if (!(options.isElectron ?? typeof process.versions.electron === "string")) {
    return options.execPath ?? process.execPath;
  }

  throw new Error(
    "Electron runtime requires a Node binary for CLI commands; set MSGCODE_NODE_PATH, launch via npm, or provide MSGCODE_RUNTIME_ROOT with bundled node",
  );
}

export function applyElectronDebugSwitches(
  appLike: { commandLine: { appendSwitch(name: string, value?: string): void } },
  env: NodeJS.ProcessEnv = process.env,
): void {
  const remoteDebugPort = resolveElectronRemoteDebugPort(env);
  if (remoteDebugPort) {
    appLike.commandLine.appendSwitch("remote-debugging-port", remoteDebugPort);
  }
}

export function buildRendererV2RouteUrl(entryModuleUrl: string, route = "/"): string {
  const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
  if (process.env.MSGCODE_RENDERER_V2_DEV === "1") {
    return `http://localhost:5173/#${normalizedRoute}`;
  }
  return `${pathToFileURL(resolveRendererV2BuildPath(entryModuleUrl)).toString()}#${normalizedRoute}`;
}

export function buildThreadSurfaceCliCommand(
  request: ThreadSurfaceRunCommandRequest,
  options?: { env?: NodeJS.ProcessEnv; nodePath?: string },
): { command: string; args: string[]; cwd: string } {
  const nodePath = options?.nodePath ?? resolveElectronCliNodePath({ env: options?.env });
  const runtimeEntry = resolveRuntimeEntry("cli", {
    env: options?.env,
    nodePath,
  });
  return {
    command: runtimeEntry.command,
    args: [...runtimeEntry.args, ...buildThreadSurfaceCliArgs(request)],
    cwd: runtimeEntry.workingDirectory,
  };
}

export function buildSendThreadInputCliCommand(
  request: SendThreadInputRequest,
  options?: { env?: NodeJS.ProcessEnv; nodePath?: string },
): { command: string; args: string[]; cwd: string } {
  const nodePath = options?.nodePath ?? resolveElectronCliNodePath({ env: options?.env });
  const runtimeEntry = resolveRuntimeEntry("cli", {
    env: options?.env,
    nodePath,
  });
  return {
    command: runtimeEntry.command,
    args: [
      ...runtimeEntry.args,
      "appliance",
      "thread-input-run",
      "--workspace",
      request.workspacePath,
      "--thread-id",
      request.threadId,
      "--text",
      request.text,
    ],
    cwd: runtimeEntry.workingDirectory,
  };
}

interface DetachedThreadInputChildLike {
  unref(): void;
  once?(
    event: "close" | "error",
    listener: (...args: unknown[]) => void,
  ): DetachedThreadInputChildLike;
}

interface RunSendThreadInputDeps {
  persistUserTurn?: (request: SendThreadInputRequest) => Promise<PersistedThreadInput | void>;
  continueThreadInput?: (request: SendThreadInputRequest) => Promise<void>;
  startDetachedTask?: (task: () => Promise<void>) => DetachedThreadInputChildLike;
  afterSpawn?: (
    child: DetachedThreadInputChildLike,
    request: SendThreadInputRequest,
    persisted: PersistedThreadInput | null,
  ) => void;
}

interface ThreadUpdatePushDeps {
  notify?: (payload: ThreadUpdateEventPayload) => void;
  watchFile?: (
    filePath: string,
    listener: (eventType: string) => void,
  ) => { close(): void };
}

interface ThreadUpdateEventPayload {
  workspacePath: string;
  threadId: string;
}

interface ThreadUpdateWindowLike {
  webContents: {
    send(channel: string, payload: ThreadUpdateEventPayload): void;
  };
}

interface ShowPathInFinderDeps {
  reveal?: (targetPath: string) => void;
}

interface RunSetWorkspaceMemoryEnabledDeps {
  saveConfig?: (
    workspacePath: string,
    config: { "memory.inject.enabled": boolean },
  ) => Promise<void>;
}

interface RunPatchGlobalSettingsDeps {
  patchGlobalSettings?: (request: PatchGlobalSettingsRequest) => Promise<Settings>;
}

interface RunPatchSettingsProvidersDeps {
  readProviders?: () => Promise<UserProvidersConfig>;
  writeProviders?: (registry: UserProvidersConfig) => Promise<void>;
  readAgentDefaults?: () => UserAgentDefaultsConfig;
  writeAgentDefaults?: (config: UserAgentDefaultsConfig) => Promise<void>;
}

interface RunProbeSettingsProviderDeps {
  readProviders?: () => Promise<UserProvidersConfig>;
  writeProviders?: (registry: UserProvidersConfig) => Promise<void>;
  probeProvider?: (params: {
    providerId: string;
    kind: "api" | "local";
    baseUrl: string;
    apiKey?: string;
    timeoutMs?: number;
    modelsListPath?: string;
  }) => Promise<RuntimeProviderProbeResult>;
}

interface WorkspaceSettingsSelectOption {
  value: string;
  label: string;
}

export interface SettingsProvidersSurfaceFile {
  path: string;
  exists: true;
  source: "providers.json";
  data: UserProvidersConfig;
}

export interface SettingsAgentDefaultsSurfaceFile {
  path: string;
  exists: true;
  source: "agent_defaults.json";
  data: UserAgentDefaultsConfig;
}

export interface SettingsProvidersPatchResult {
  providers: SettingsProvidersSurfaceFile;
  agentDefaults: SettingsAgentDefaultsSurfaceFile;
}

export interface SettingsProviderProbeResult extends RuntimeProviderProbeResult {}

export interface WorkspaceSettingsSurfaceFile {
  path: string;
  exists: boolean;
  source: "workspace/.msgcode/config.json";
  workspacePath: string;
  workspaceRoot: string;
  defaultWorkspacePath: string;
  data: {
    provider: {
      local: string;
      api: string;
      localOptions: WorkspaceSettingsSelectOption[];
      apiOptions: WorkspaceSettingsSelectOption[];
    };
    runtime: {
      kind: "agent" | "tmux";
    };
    agent: {
      conflictMode: "full" | "assisted";
    };
    memory: {
      injectEnabled: boolean;
    };
  };
}

export interface WorkspaceSettingsEnvelope {
  data: {
    workspace: WorkspaceSettingsSurfaceFile;
  };
  warnings: Diagnostic[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertAllowedKeys(
  scope: string,
  value: Record<string, unknown>,
  allowedKeys: readonly string[],
): void {
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`Unsupported ${scope} field: ${key}`);
    }
  }
}

function normalizeOptionalBoolean(scope: string, value: unknown): boolean | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${scope} must be a boolean`);
  }
  return value;
}

function normalizeOptionalEnum<T extends string>(
  scope: string,
  value: unknown,
  allowedValues: readonly T[],
): T | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (typeof value !== "string" || !allowedValues.includes(value as T)) {
    throw new Error(`${scope} must be one of: ${allowedValues.join(", ")}`);
  }
  return value as T;
}

export function normalizeGlobalSettingsPatch(request: PatchGlobalSettingsRequest): PatchGlobalSettingsRequest {
  if (!isPlainObject(request)) {
    throw new Error("Global settings patch requires an object request");
  }

  assertAllowedKeys("global settings patch", request, [
    "appearance",
    "notifications",
    "input",
    "window",
  ]);

  const patch: PatchGlobalSettingsRequest = {};
  let hasChanges = false;

  if (typeof request.appearance !== "undefined") {
    if (!isPlainObject(request.appearance)) {
      throw new Error("appearance patch must be an object");
    }
    assertAllowedKeys("appearance", request.appearance, [
      "theme",
      "density",
      "motionEnabled",
    ]);
    const appearance: NonNullable<PatchGlobalSettingsRequest["appearance"]> = {};
    const theme = normalizeOptionalEnum("appearance.theme", request.appearance.theme, [
      "system",
      "light",
      "dark",
    ]);
    const density = normalizeOptionalEnum("appearance.density", request.appearance.density, [
      "compact",
      "standard",
    ]);
    const motionEnabled = normalizeOptionalBoolean("appearance.motionEnabled", request.appearance.motionEnabled);
    if (theme) appearance.theme = theme;
    if (density) appearance.density = density;
    if (typeof motionEnabled === "boolean") appearance.motionEnabled = motionEnabled;
    if (Object.keys(appearance).length > 0) {
      patch.appearance = appearance;
      hasChanges = true;
    }
  }

  if (typeof request.notifications !== "undefined") {
    if (!isPlainObject(request.notifications)) {
      throw new Error("notifications patch must be an object");
    }
    assertAllowedKeys("notifications", request.notifications, [
      "completionPolicy",
      "soundEnabled",
    ]);
    const notifications: NonNullable<PatchGlobalSettingsRequest["notifications"]> = {};
    const completionPolicy = normalizeOptionalEnum(
      "notifications.completionPolicy",
      request.notifications.completionPolicy,
      ["always", "unfocused-only", "off"],
    );
    const soundEnabled = normalizeOptionalBoolean(
      "notifications.soundEnabled",
      request.notifications.soundEnabled,
    );
    if (completionPolicy) notifications.completionPolicy = completionPolicy;
    if (typeof soundEnabled === "boolean") notifications.soundEnabled = soundEnabled;
    if (Object.keys(notifications).length > 0) {
      patch.notifications = notifications;
      hasChanges = true;
    }
  }

  if (typeof request.input !== "undefined") {
    if (!isPlainObject(request.input)) {
      throw new Error("input patch must be an object");
    }
    assertAllowedKeys("input", request.input, [
      "enterToSend",
      "longTextSendKey",
    ]);
    const input: NonNullable<PatchGlobalSettingsRequest["input"]> = {};
    const enterToSend = normalizeOptionalBoolean("input.enterToSend", request.input.enterToSend);
    const longTextSendKey = normalizeOptionalEnum(
      "input.longTextSendKey",
      request.input.longTextSendKey,
      ["enter", "cmd-enter"],
    );
    if (typeof enterToSend === "boolean") input.enterToSend = enterToSend;
    if (longTextSendKey) input.longTextSendKey = longTextSendKey;
    if (Object.keys(input).length > 0) {
      patch.input = input;
      hasChanges = true;
    }
  }

  if (typeof request.window !== "undefined") {
    if (!isPlainObject(request.window)) {
      throw new Error("window patch must be an object");
    }
    assertAllowedKeys("window", request.window, [
      "preventSleepWhileRunning",
    ]);
    const windowPatch: NonNullable<PatchGlobalSettingsRequest["window"]> = {};
    const preventSleepWhileRunning = normalizeOptionalBoolean(
      "window.preventSleepWhileRunning",
      request.window.preventSleepWhileRunning,
    );
    if (typeof preventSleepWhileRunning === "boolean") {
      windowPatch.preventSleepWhileRunning = preventSleepWhileRunning;
    }
    if (Object.keys(windowPatch).length > 0) {
      patch.window = windowPatch;
      hasChanges = true;
    }
  }

  if (!hasChanges) {
    throw new Error("Global settings patch requires at least one supported field");
  }

  return patch;
}

function normalizeOptionalTrimmedString(scope: string, value: unknown): string | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`${scope} must be a string`);
  }
  const normalized = value.trim();
  return normalized || undefined;
}

function normalizeOptionalTextField(scope: string, value: unknown): string | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`${scope} must be a string`);
  }
  return value.trim();
}

function resolveRequiredProviderRecord(
  registry: UserProvidersConfig,
  providerId: string,
): NonNullable<UserProvidersConfig["providers"][string]> {
  const record = registry.providers[providerId];
  if (!record) {
    throw new Error(`providers.json 缺少 provider: ${providerId}`);
  }
  return record;
}

function resolvePreferredProviderTextModel(record: UserProviderRecord): string {
  const configuredFallback = normalizeOptionalTrimmedString(
    `providers.${record.id}.fallbackTextModel`,
    record.fallbackTextModel,
  );
  if (typeof configuredFallback !== "undefined") {
    return configuredFallback;
  }

  const configuredModels = Object.values(record.models ?? {})
    .filter((entry) => entry.enabled !== false)
    .sort((left, right) => {
      const leftDiscovered = left.discovered === true ? 1 : 0;
      const rightDiscovered = right.discovered === true ? 1 : 0;
      if (leftDiscovered !== rightDiscovered) {
        return rightDiscovered - leftDiscovered;
      }
      return left.id.localeCompare(right.id, "en");
    });

  const configuredModel = configuredModels[0]?.id?.trim();
  if (configuredModel) {
    return configuredModel;
  }

  return resolveProviderDefaultFallbackModel({
    providerId: record.id,
    kind: record.kind,
  });
}

function buildDiscoveredProviderModels(
  models: RuntimeProviderProbeResult["models"],
  existingModels: UserProviderRecord["models"],
): NonNullable<UserProviderRecord["models"]> {
  const nextModels: NonNullable<UserProviderRecord["models"]> = {};

  for (const [modelId, record] of Object.entries(existingModels ?? {})) {
    if (record.discovered === false) {
      nextModels[modelId] = record;
    }
  }

  for (const entry of models) {
    const modelId = entry.id.trim();
    if (!modelId) {
      continue;
    }
    const previous = existingModels?.[modelId];
    nextModels[modelId] = {
      id: modelId,
      name: entry.label?.trim() || previous?.name?.trim() || modelId,
      enabled: previous?.enabled ?? true,
      discovered: true,
      capabilities: previous?.capabilities,
      contextWindow: previous?.contextWindow,
      maxOutputTokens: previous?.maxOutputTokens,
      override: previous?.override,
    };
  }

  return nextModels;
}

function buildPatchedProviderModels(
  models: NonNullable<PatchSettingsProvidersRequest["provider"]>["models"],
  existingModels: UserProviderRecord["models"],
): NonNullable<UserProviderRecord["models"]> {
  const nextModels: NonNullable<UserProviderRecord["models"]> = {};

  for (const entry of models ?? []) {
    const modelId = entry.id.trim();
    if (!modelId) {
      continue;
    }
    const previous = existingModels?.[modelId];
    nextModels[modelId] = {
      id: modelId,
      name: entry.name?.trim() || previous?.name?.trim() || modelId,
      enabled: typeof entry.enabled === "boolean" ? entry.enabled : previous?.enabled ?? true,
      discovered: typeof entry.discovered === "boolean" ? entry.discovered : previous?.discovered ?? false,
      capabilities: previous?.capabilities,
      contextWindow: previous?.contextWindow,
      maxOutputTokens: previous?.maxOutputTokens,
      override: previous?.override,
    };
  }

  return nextModels;
}

function resolveProviderSeed(
  providerId: string,
  providerPatch: NonNullable<PatchSettingsProvidersRequest["provider"]>,
): UserProviderRecord {
  const catalogEntry = getProviderCatalogEntry(providerId);
  const kind = providerPatch.kind ?? catalogEntry?.kind;
  const protocol = providerPatch.protocol ?? catalogEntry?.protocol;
  const name = providerPatch.name ?? catalogEntry?.name;
  if (!kind) {
    throw new Error(`provider ${providerId} 缺少 kind`);
  }
  if (!protocol) {
    throw new Error(`provider ${providerId} 缺少 protocol`);
  }
  if (!name?.trim()) {
    throw new Error(`provider ${providerId} 缺少 name`);
  }

  const baseUrl = typeof providerPatch.baseUrl !== "undefined"
    ? providerPatch.baseUrl
    : catalogEntry?.baseUrl ?? "";

  return {
    id: providerId,
    name: name.trim(),
    kind,
    protocol,
    baseUrl,
    apiKey: typeof providerPatch.apiKey !== "undefined" ? providerPatch.apiKey : "",
    enabled: typeof providerPatch.enabled === "boolean" ? providerPatch.enabled : Boolean(catalogEntry?.builtin),
    fallbackTextModel:
      typeof providerPatch.fallbackTextModel !== "undefined"
        ? providerPatch.fallbackTextModel
        : resolveProviderDefaultFallbackModel({ providerId, kind }),
    models: buildPatchedProviderModels(providerPatch.models, {}),
  };
}

function mergeProviderRecord(
  record: UserProviderRecord,
  providerPatch: NonNullable<PatchSettingsProvidersRequest["provider"]>,
): UserProviderRecord {
  const nextKind = providerPatch.kind ?? record.kind;
  return {
    ...record,
    id: record.id,
    name: typeof providerPatch.name !== "undefined" ? providerPatch.name : record.name,
    kind: nextKind,
    protocol: providerPatch.protocol ?? record.protocol,
    baseUrl: typeof providerPatch.baseUrl !== "undefined" ? providerPatch.baseUrl : record.baseUrl,
    apiKey: typeof providerPatch.apiKey !== "undefined" ? providerPatch.apiKey : record.apiKey,
    enabled: typeof providerPatch.enabled === "boolean" ? providerPatch.enabled : record.enabled,
    fallbackTextModel:
      typeof providerPatch.fallbackTextModel !== "undefined"
        ? providerPatch.fallbackTextModel
        : record.fallbackTextModel ?? resolveProviderDefaultFallbackModel({ providerId: record.id, kind: nextKind }),
    models:
      typeof providerPatch.models !== "undefined"
        ? buildPatchedProviderModels(providerPatch.models, record.models)
        : record.models ?? {},
  };
}

function resolveReplacementProviderAfterRemoval(
  registry: UserProvidersConfig,
  kind: UserProviderRecord["kind"],
): UserProviderRecord {
  const defaultProviderId = kind === "api"
    ? buildDefaultAgentDefaultsConfig().defaults.api.provider
    : buildDefaultAgentDefaultsConfig().defaults.local.provider;

  const remainingProviders = Object.values(registry.providers)
    .filter((provider) => provider.kind === kind)
    .sort((left, right) => {
      const leftDefault = left.id === defaultProviderId ? 1 : 0;
      const rightDefault = right.id === defaultProviderId ? 1 : 0;
      if (leftDefault !== rightDefault) {
        return rightDefault - leftDefault;
      }
      return left.name.localeCompare(right.name, "zh-CN");
    });

  const replacement = remainingProviders[0];
  if (replacement) {
    return replacement;
  }

  throw new Error(`至少保留一个${kind === "api" ? "API" : "本地"} provider`);
}

function normalizeProviderModelsPatch(
  scope: string,
  value: unknown,
): NonNullable<PatchSettingsProvidersRequest["provider"]>["models"] {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new Error(`${scope} must be an array`);
  }

  return value.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Error(`${scope}[${index}] must be an object`);
    }
    assertAllowedKeys(`${scope}[${index}]`, entry, ["id", "name", "enabled", "discovered"]);
    const id = normalizeOptionalTrimmedString(`${scope}[${index}].id`, entry.id);
    if (!id) {
      throw new Error(`${scope}[${index}].id must be a non-empty string`);
    }
    const name = normalizeOptionalTrimmedString(`${scope}[${index}].name`, entry.name);
    const enabled = normalizeOptionalBoolean(`${scope}[${index}].enabled`, entry.enabled);
    const discovered = normalizeOptionalBoolean(`${scope}[${index}].discovered`, entry.discovered);

    return {
      id,
      ...(typeof name !== "undefined" ? { name } : {}),
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(typeof discovered === "boolean" ? { discovered } : {}),
    };
  });
}

export function normalizeSettingsProvidersPatch(
  request: PatchSettingsProvidersRequest,
): PatchSettingsProvidersRequest {
  if (!isPlainObject(request)) {
    throw new Error("Settings providers patch requires an object request");
  }

  assertAllowedKeys("settings providers patch", request, [
    "providerId",
    "removeProvider",
    "provider",
    "defaults",
  ]);

  const providerId = normalizeOptionalTrimmedString(
    "settings providers patch.providerId",
    request.providerId,
  );
  const patch: PatchSettingsProvidersRequest = {};
  let hasChanges = false;
  const removeProvider = normalizeOptionalBoolean(
    "settings providers patch.removeProvider",
    request.removeProvider,
  );

  if (removeProvider) {
    if (!providerId) {
      throw new Error("removeProvider requires providerId");
    }
    if (typeof request.provider !== "undefined" || typeof request.defaults !== "undefined") {
      throw new Error("removeProvider cannot be combined with provider/defaults patch");
    }
    patch.providerId = providerId;
    patch.removeProvider = true;
    hasChanges = true;
  }

  if (typeof request.provider !== "undefined") {
    if (!isPlainObject(request.provider)) {
      throw new Error("provider patch must be an object");
    }
    assertAllowedKeys("provider", request.provider, [
      "id",
      "name",
      "kind",
      "protocol",
      "baseUrl",
      "apiKey",
      "enabled",
      "fallbackTextModel",
      "models",
    ]);

    const providerPatch: NonNullable<PatchSettingsProvidersRequest["provider"]> = {};
    const nextProviderId = normalizeOptionalTrimmedString("provider.id", request.provider.id);
    const effectiveProviderId = providerId ?? nextProviderId;
    if (!effectiveProviderId) {
      throw new Error("Provider patch requires providerId or provider.id");
    }
    if (nextProviderId) {
      providerPatch.id = nextProviderId;
    }

    const name = normalizeOptionalTrimmedString("provider.name", request.provider.name);
    if (typeof name !== "undefined") {
      providerPatch.name = name;
      hasChanges = true;
    }

    const kind = normalizeOptionalEnum("provider.kind", request.provider.kind, ["api", "local"]);
    if (typeof kind !== "undefined") {
      providerPatch.kind = kind;
      hasChanges = true;
    }

    const protocol = normalizeOptionalEnum(
      "provider.protocol",
      request.provider.protocol,
      ["openai-compatible", "anthropic-compatible"],
    ) as ProviderProtocol | undefined;
    if (typeof protocol !== "undefined") {
      providerPatch.protocol = protocol;
      hasChanges = true;
    }

    const baseUrl = normalizeOptionalTextField("provider.baseUrl", request.provider.baseUrl);
    if (typeof baseUrl !== "undefined") {
      providerPatch.baseUrl = baseUrl;
      hasChanges = true;
    }

    const apiKey = normalizeOptionalTextField("provider.apiKey", request.provider.apiKey);
    if (typeof apiKey !== "undefined") {
      providerPatch.apiKey = apiKey;
      hasChanges = true;
    }

    const enabled = normalizeOptionalBoolean("provider.enabled", request.provider.enabled);
    if (typeof enabled === "boolean") {
      providerPatch.enabled = enabled;
      hasChanges = true;
    }

    const fallbackTextModel = normalizeOptionalTextField(
      "provider.fallbackTextModel",
      request.provider.fallbackTextModel,
    );
    if (typeof fallbackTextModel !== "undefined") {
      providerPatch.fallbackTextModel = fallbackTextModel;
      hasChanges = true;
    }

    const models = normalizeProviderModelsPatch("provider.models", request.provider.models);
    if (typeof models !== "undefined") {
      providerPatch.models = models;
      hasChanges = true;
    }

    if (Object.keys(providerPatch).length > 0) {
      patch.providerId = effectiveProviderId;
      patch.provider = providerPatch;
    }
  }

  if (typeof request.defaults !== "undefined") {
    if (!isPlainObject(request.defaults)) {
      throw new Error("defaults patch must be an object");
    }
    assertAllowedKeys("defaults", request.defaults, ["api", "local"]);

    const defaultsPatch: NonNullable<PatchSettingsProvidersRequest["defaults"]> = {};

    if (typeof request.defaults.api !== "undefined") {
      if (!isPlainObject(request.defaults.api)) {
        throw new Error("defaults.api patch must be an object");
      }
      assertAllowedKeys("defaults.api", request.defaults.api, ["provider"]);
      const nextProvider = normalizeOptionalTrimmedString(
        "defaults.api.provider",
        request.defaults.api.provider,
      );
      if (!nextProvider) {
        throw new Error("defaults.api patch requires provider");
      }
      defaultsPatch.api = {};
      defaultsPatch.api.provider = nextProvider;
      hasChanges = true;
    }

    if (typeof request.defaults.local !== "undefined") {
      if (!isPlainObject(request.defaults.local)) {
        throw new Error("defaults.local patch must be an object");
      }
      assertAllowedKeys("defaults.local", request.defaults.local, ["provider"]);
      const nextProvider = normalizeOptionalTrimmedString(
        "defaults.local.provider",
        request.defaults.local.provider,
      );
      if (!nextProvider) {
        throw new Error("defaults.local patch requires provider");
      }
      defaultsPatch.local = {};
      defaultsPatch.local.provider = nextProvider;
      hasChanges = true;
    }

    if (Object.keys(defaultsPatch).length > 0) {
      patch.defaults = defaultsPatch;
    }
  }

  if (!hasChanges) {
    throw new Error("Settings providers patch requires at least one supported field");
  }

  return patch;
}

export function normalizeProbeSettingsProviderRequest(
  request: ProbeSettingsProviderRequest,
): ProbeSettingsProviderRequest {
  if (!isPlainObject(request)) {
    throw new Error("Settings provider probe requires an object request");
  }

  assertAllowedKeys("settings provider probe", request, [
    "providerId",
    "provider",
  ]);

  const providerId = normalizeOptionalTrimmedString(
    "settings provider probe.providerId",
    request.providerId,
  );
  if (!providerId) {
    throw new Error("Provider probe requires a non-empty providerId");
  }

  const probeRequest: ProbeSettingsProviderRequest = {
    providerId,
  };

  if (typeof request.provider !== "undefined") {
    if (!isPlainObject(request.provider)) {
      throw new Error("provider probe override must be an object");
    }
    assertAllowedKeys("provider probe override", request.provider, [
      "id",
      "name",
      "kind",
      "protocol",
      "baseUrl",
      "apiKey",
      "enabled",
      "fallbackTextModel",
      "models",
    ]);

    const providerPatch: NonNullable<ProbeSettingsProviderRequest["provider"]> = {};
    const nextProviderId = normalizeOptionalTrimmedString("provider probe.id", request.provider.id);
    if (nextProviderId) {
      providerPatch.id = nextProviderId;
    }
    const name = normalizeOptionalTrimmedString("provider probe.name", request.provider.name);
    if (typeof name !== "undefined") {
      providerPatch.name = name;
    }
    const kind = normalizeOptionalEnum("provider probe.kind", request.provider.kind, ["api", "local"]);
    if (typeof kind !== "undefined") {
      providerPatch.kind = kind;
    }
    const protocol = normalizeOptionalEnum(
      "provider probe.protocol",
      request.provider.protocol,
      ["openai-compatible", "anthropic-compatible"],
    ) as ProviderProtocol | undefined;
    if (typeof protocol !== "undefined") {
      providerPatch.protocol = protocol;
    }
    const baseUrl = normalizeOptionalTextField("provider probe.baseUrl", request.provider.baseUrl);
    if (typeof baseUrl !== "undefined") {
      providerPatch.baseUrl = baseUrl;
    }
    const apiKey = normalizeOptionalTextField("provider probe.apiKey", request.provider.apiKey);
    if (typeof apiKey !== "undefined") {
      providerPatch.apiKey = apiKey;
    }
    const enabled = normalizeOptionalBoolean("provider probe.enabled", request.provider.enabled);
    if (typeof enabled === "boolean") {
      providerPatch.enabled = enabled;
    }

    if (Object.keys(providerPatch).length > 0) {
      probeRequest.provider = providerPatch;
    }
  }

  return probeRequest;
}

function normalizeWorkspaceConfigString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim();
}

function getWorkspaceConfigPath(workspacePath: string): string {
  return path.join(workspacePath, ".msgcode", "config.json");
}

function resolveWorkspaceSettingsPath(rawWorkspacePath?: string): string {
  const raw = String(rawWorkspacePath ?? "").trim();
  const workspaceRoot = getWorkspaceRootFromEnvOrDefault();
  if (!raw) {
    return path.join(workspaceRoot, DEFAULT_WORKSPACE_DIRNAME);
  }
  if (raw === "~") {
    return process.env.HOME ? process.env.HOME : raw;
  }
  if (raw.startsWith("~/")) {
    return process.env.HOME ? path.join(process.env.HOME, raw.slice(2)) : raw;
  }
  if (path.isAbsolute(raw)) {
    return path.resolve(raw);
  }
  return path.join(workspaceRoot, raw);
}

function resolveProviderLabel(
  registry: UserProvidersConfig,
  providerId: string | undefined,
): string | undefined {
  const normalized = normalizeWorkspaceConfigString(providerId);
  if (!normalized) {
    return undefined;
  }
  return registry.providers[normalized]?.name ?? normalized;
}

function buildProviderFallbackOption(
  registry: UserProvidersConfig,
  kind: UserProviderRecord["kind"],
  providerId: string | undefined,
): WorkspaceSettingsSelectOption {
  const label = resolveProviderLabel(registry, providerId);
  if (!label) {
    return {
      value: "",
      label: kind === "local" ? "Follow Default Local Provider" : "Follow Default API Provider",
    };
  }
  return {
    value: "",
    label: `Follow Default (${label})`,
  };
}

function buildProviderOptions(params: {
  registry: UserProvidersConfig;
  kind: UserProviderRecord["kind"];
  selectedValue: string;
  fallbackProviderId?: string;
}): WorkspaceSettingsSelectOption[] {
  const options = [
    buildProviderFallbackOption(params.registry, params.kind, params.fallbackProviderId),
    ...Object.values(params.registry.providers)
      .filter((provider) => provider.kind === params.kind)
      .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
      .map((provider) => ({
        value: provider.id,
        label: provider.name,
      })),
  ];

  if (
    params.selectedValue &&
    !options.some((option) => option.value === params.selectedValue)
  ) {
    options.push({
      value: params.selectedValue,
      label: params.selectedValue,
    });
  }

  return options;
}

export function normalizeWorkspaceSettingsPatch(
  request: PatchWorkspaceSettingsRequest,
): PatchWorkspaceSettingsRequest {
  if (!isPlainObject(request)) {
    throw new Error("Workspace settings patch requires an object request");
  }

  assertAllowedKeys("workspace settings patch", request, [
    "workspacePath",
    "provider",
    "runtime",
    "agent",
    "memory",
  ]);

  const workspacePath = normalizeOptionalTrimmedString(
    "workspace settings patch.workspacePath",
    request.workspacePath,
  );
  if (!workspacePath) {
    throw new Error("Workspace settings patch requires a non-empty workspacePath");
  }

  const patch: PatchWorkspaceSettingsRequest = { workspacePath };
  let hasChanges = false;

  if (typeof request.provider !== "undefined") {
    if (!isPlainObject(request.provider)) {
      throw new Error("provider patch must be an object");
    }
    assertAllowedKeys("provider", request.provider, ["local", "api"]);
    const provider: NonNullable<PatchWorkspaceSettingsRequest["provider"]> = {};
    if (typeof request.provider.local !== "undefined") {
      provider.local = normalizeOptionalTrimmedString("provider.local", request.provider.local) ?? "";
      hasChanges = true;
    }
    if (typeof request.provider.api !== "undefined") {
      provider.api = normalizeOptionalTrimmedString("provider.api", request.provider.api) ?? "";
      hasChanges = true;
    }
    if (Object.keys(provider).length > 0) {
      patch.provider = provider;
    }
  }

  if (typeof request.runtime !== "undefined") {
    if (!isPlainObject(request.runtime)) {
      throw new Error("runtime patch must be an object");
    }
    assertAllowedKeys("runtime", request.runtime, ["kind"]);
    const runtime: NonNullable<PatchWorkspaceSettingsRequest["runtime"]> = {};
    const kind = normalizeOptionalEnum("runtime.kind", request.runtime.kind, [
      "agent",
      "tmux",
    ]);
    if (kind) {
      runtime.kind = kind;
      hasChanges = true;
    }
    if (Object.keys(runtime).length > 0) {
      patch.runtime = runtime;
    }
  }

  if (typeof request.agent !== "undefined") {
    if (!isPlainObject(request.agent)) {
      throw new Error("agent patch must be an object");
    }
    assertAllowedKeys("agent", request.agent, ["conflictMode"]);
    const agent: NonNullable<PatchWorkspaceSettingsRequest["agent"]> = {};
    const conflictMode = normalizeOptionalEnum("agent.conflictMode", request.agent.conflictMode, [
      "full",
      "assisted",
    ]);
    if (conflictMode) {
      agent.conflictMode = conflictMode;
      hasChanges = true;
    }
    if (Object.keys(agent).length > 0) {
      patch.agent = agent;
    }
  }

  if (typeof request.memory !== "undefined") {
    if (!isPlainObject(request.memory)) {
      throw new Error("memory patch must be an object");
    }
    assertAllowedKeys("memory", request.memory, ["injectEnabled"]);
    const memory: NonNullable<PatchWorkspaceSettingsRequest["memory"]> = {};
    const injectEnabled = normalizeOptionalBoolean("memory.injectEnabled", request.memory.injectEnabled);
    if (typeof injectEnabled === "boolean") {
      memory.injectEnabled = injectEnabled;
      hasChanges = true;
    }
    if (Object.keys(memory).length > 0) {
      patch.memory = memory;
    }
  }

  if (!hasChanges) {
    throw new Error("Workspace settings patch requires at least one supported field");
  }

  return patch;
}

export function bindThreadUpdatePush(
  child: DetachedThreadInputChildLike,
  persisted: PersistedThreadInput,
  deps: ThreadUpdatePushDeps = {},
): void {
  const notify = deps.notify ?? (() => {});
  const watchFile =
    deps.watchFile ??
    ((filePath: string, listener: (eventType: string) => void): FSWatcher =>
      watch(filePath, (eventType) => {
        listener(eventType);
      }));

  const notifyThreadUpdated = (): void => {
    notify({
      workspacePath: persisted.workspacePath,
      threadId: persisted.threadId,
    });
  };

  let watcher: { close(): void } | null = null;
  try {
    watcher = watchFile(persisted.threadFilePath, (eventType) => {
      if (eventType !== "change" && eventType !== "rename") {
        return;
      }
      notifyThreadUpdated();
    });
  } catch {
    child.once?.("close", notifyThreadUpdated);
    child.once?.("error", notifyThreadUpdated);
    return;
  }

  const closeWatcher = (): void => {
    watcher?.close();
    notifyThreadUpdated();
  };

  child.once?.("close", closeWatcher);
  child.once?.("error", closeWatcher);
}

function notifyThreadUpdatedWindows(
  windows: readonly ThreadUpdateWindowLike[],
  payload: ThreadUpdateEventPayload,
): void {
  for (const window of windows) {
    window.webContents.send(getThreadUpdateChannel(), payload);
  }
}

function bindThreadUpdateNotifications(
  child: DetachedThreadInputChildLike,
  request: SendThreadInputRequest,
  persisted: PersistedThreadInput | null,
  notify: (payload: ThreadUpdateEventPayload) => void,
): void {
  if (persisted?.threadFilePath) {
    bindThreadUpdatePush(child, persisted, { notify });
    return;
  }

  const fallbackNotify = (): void => {
    notify({
      workspacePath: request.workspacePath,
      threadId: request.threadId,
    });
  };
  child.once?.("close", fallbackNotify);
  child.once?.("error", fallbackNotify);
}

export function startDetachedThreadInputTask(
  task: () => Promise<void>,
): DetachedThreadInputChildLike {
  const listeners = {
    close: [] as Array<(...args: unknown[]) => void>,
    error: [] as Array<(...args: unknown[]) => void>,
  };
  let settledEvent: "close" | "error" | null = null;
  let settledArgs: unknown[] = [];

  const emit = (event: "close" | "error", ...args: unknown[]): void => {
    settledEvent = event;
    settledArgs = args;
    for (const listener of listeners[event]) {
      listener(...args);
    }
  };

  queueMicrotask(() => {
    void task()
      .then(() => {
        emit("close", 0);
      })
      .catch((error) => {
        emit("error", error);
      });
  });

  return {
    unref() {},
    once(event, listener) {
      if (settledEvent === event) {
        queueMicrotask(() => {
          listener(...settledArgs);
        });
        return this;
      }
      listeners[event].push(listener);
      return this;
    },
  };
}

export async function runThreadSurfaceCommand(
  request: ThreadSurfaceRunCommandRequest,
  options?: { env?: NodeJS.ProcessEnv; nodePath?: string },
): Promise<unknown> {
  if (request.command === "settings") {
    return await readSettingsGlobalSurface();
  }

  if (request.command === "workspace-tree") {
    const { readWorkspaceTreeSurface } = await import("../runtime/workspace-tree-surface.js");
    return await readWorkspaceTreeSurface();
  }

  if (request.command === "shared") {
    const startTime = Date.now();
    const workspacePath = getWorkspacePath(request.workspace);
    const errors: Diagnostic[] = [];
    if (!existsSync(workspacePath)) {
      errors.push(buildMissingWorkspaceError(workspacePath, request.workspace));
    }

    const { data, warnings } = errors.length === 0
      ? await (await import("../runtime/workspace-shared-surface.js")).readWorkspaceSharedSurface(workspacePath)
      : {
          data: {
            workspacePath,
            profile: {
              workspacePath,
              profile: { sourcePath: path.join(workspacePath, ".msgcode", "config.json"), name: "" },
              memory: { enabled: false, topK: 0, maxChars: 0 },
              soul: { path: path.join(workspacePath, ".msgcode", "SOUL.md"), exists: false, content: "" },
              organization: { path: path.join(workspacePath, ".msgcode", "ORG.md"), exists: false, name: "", city: "", cityField: "city" as const },
            },
            capabilities: {
              workspacePath,
              runtime: { kind: "agent" as const, lane: "api" as const, agentProvider: "none" as const, tmuxClient: "none" as const },
              capabilities: [],
            },
            hall: {
              workspacePath,
              org: {
                path: path.join(workspacePath, ".msgcode", "ORG.md"),
                exists: false,
                name: "",
                taxRegion: "",
                uscc: "",
              },
              runtime: {
                appVersion: "",
                configPath: "",
                logPath: "",
                summary: { status: "error", warnings: 0, errors: 1 },
                categories: [],
              },
              packs: { builtin: [], user: [] },
              sites: [],
            },
            neighbor: {
              workspacePath,
              configPath: path.join(workspacePath, ".msgcode", "neighbor.config.json"),
              neighborsPath: path.join(workspacePath, ".msgcode", "neighbors.json"),
              mailboxPath: path.join(workspacePath, ".msgcode", "neighbor-mailbox.jsonl"),
              enabled: false,
              self: { nodeId: "", publicIdentity: "" },
              summary: { unreadCount: 0, lastMessageAt: "", lastProbeAt: "", reachableCount: 0 },
              neighbors: [],
              mailbox: { updatedAt: "", entries: [] },
            },
          },
          warnings: [] as Diagnostic[],
        };

    const status = errors.length > 0 ? "error" : warnings.length > 0 ? "warning" : "pass";
    return createEnvelope(
      `msgcode appliance shared --workspace ${request.workspace}`,
      startTime,
      status,
      data,
      warnings,
      errors,
    );
  }

  if (request.command === "thread") {
    const startTime = Date.now();
    const workspacePath = getWorkspacePath(request.workspace);
    const errors: Diagnostic[] = [];
    if (!existsSync(workspacePath)) {
      errors.push(buildMissingWorkspaceError(workspacePath, request.workspace));
    }

    const requestedThreadId = request.threadId.trim();
    const { data, warnings, found, readable } = errors.length === 0
      ? await (await import("../runtime/workspace-thread-surface.js")).readWorkspaceThreadDetailSurface(
          workspacePath,
          requestedThreadId,
        )
      : {
          data: {
            workspacePath,
            threadId: requestedThreadId,
            thread: null,
            people: { count: 0 },
            workStatus: { updatedAt: "", currentThreadEntries: [], recentEntries: [] },
            schedules: [],
          },
          warnings: [] as Diagnostic[],
          found: false,
          readable: false,
        };

    if (errors.length === 0 && !found) {
      errors.push({
        code: "APPLIANCE_THREAD_MISSING",
        message: "线程不存在",
        hint: "检查 threadId 是否仍在活跃线程列表中，或是否已归档",
        details: { workspacePath, threadId: requestedThreadId },
      });
    } else if (errors.length === 0 && !readable) {
      errors.push({
        code: "APPLIANCE_THREAD_UNREADABLE",
        message: "线程文件不可读",
        hint: "修正 thread markdown，再重新读取",
        details: { workspacePath, threadId: requestedThreadId },
      });
    }

    const status = errors.length > 0 ? "error" : warnings.length > 0 ? "warning" : "pass";
    return createEnvelope(
      `msgcode appliance thread --workspace ${request.workspace} --thread-id ${request.threadId}`,
      startTime,
      status,
      data,
      warnings,
      errors,
    );
  }

  const command = buildThreadSurfaceCliCommand(request, options);

  return await new Promise((resolve, reject) => {
    const child = spawn(command.command, command.args, {
      cwd: command.cwd,
      env: options?.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `Thread surface bridge command failed: ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function runSendThreadInput(
  request: SendThreadInputRequest,
  deps: RunSendThreadInputDeps = {},
): Promise<void> {
  const persistUserTurn = deps.persistUserTurn
    ?? (await import("../runtime/thread-input.js")).sendThreadInput;
  const continueThreadInput = deps.continueThreadInput
    ?? (await import("../runtime/thread-input.js")).runThreadInputProcess;
  const startDetachedTask = deps.startDetachedTask ?? startDetachedThreadInputTask;

  const persisted = (await persistUserTurn(request)) ?? null;
  const child = startDetachedTask(async () => {
    await continueThreadInput(request);
  });
  deps.afterSpawn?.(child, request, persisted);
  child.unref();
}

export async function runCreateWorkspace(
  request: CreateWorkspaceRequest = {},
): Promise<unknown> {
  const { createWorkspace } = await import("../runtime/workspace-tree-surface.js");
  return await createWorkspace(request);
}

export async function runCreateThread(
  request: CreateThreadRequest,
): Promise<unknown> {
  const { createThread } = await import("../runtime/thread-input.js");
  return await createThread(request);
}

export async function ensureElectronGlobalConfigReady(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const { ensureGlobalFirstRun } = await import("../runtime/first-run-init.js");
  await ensureGlobalFirstRun({
    configDir: getMsgcodeConfigDir(env),
  });
}

export async function runShowPathInFinder(
  request: ShowPathInFinderRequest,
  deps: ShowPathInFinderDeps = {},
): Promise<void> {
  const rawPath = String(request.path ?? "").trim();
  if (!rawPath) {
    throw new Error("Thread surface show-in-finder requires a non-empty path");
  }
  const targetPath = path.resolve(rawPath);
  if (!existsSync(targetPath)) {
    throw new Error(`Thread surface path not found: ${targetPath}`);
  }
  if (deps.reveal) {
    deps.reveal(targetPath);
    return;
  }
  const { shell } = await import("electron");
  shell.showItemInFolder(targetPath);
}

export async function runSetWorkspaceMemoryEnabled(
  request: SetWorkspaceMemoryEnabledRequest,
  deps: RunSetWorkspaceMemoryEnabledDeps = {},
): Promise<void> {
  const workspacePath = String(request.workspacePath ?? "").trim();
  if (!workspacePath) {
    throw new Error("Thread surface memory toggle requires a non-empty workspacePath");
  }
  if (typeof request.enabled !== "boolean") {
    throw new Error("Thread surface memory toggle requires a boolean enabled flag");
  }
  const saveConfig = deps.saveConfig ?? saveWorkspaceConfig;
  await saveConfig(workspacePath, {
    "memory.inject.enabled": request.enabled,
  });
}

export async function runPatchGlobalSettings(
  request: PatchGlobalSettingsRequest,
  deps: RunPatchGlobalSettingsDeps = {},
): Promise<{
  path: string;
  exists: true;
  source: "settings.json";
  data: Settings;
}> {
  const nextPatch = normalizeGlobalSettingsPatch(request);
  const applyPatch = deps.patchGlobalSettings ?? patchSettings;
  const data = await applyPatch(nextPatch);
  return {
    path: getSettingsPath(),
    exists: true,
    source: "settings.json",
    data,
  };
}

export async function runPatchSettingsProviders(
  request: PatchSettingsProvidersRequest,
  deps: RunPatchSettingsProvidersDeps = {},
): Promise<SettingsProvidersPatchResult> {
  const nextPatch = normalizeSettingsProvidersPatch(request);
  const readProviders = deps.readProviders ?? (async () => readProvidersConfig());
  const writeProviders = deps.writeProviders ?? writeProvidersConfig;
  const readAgentDefaults = deps.readAgentDefaults ?? readAgentDefaultsConfig;
  const writeAgentDefaults = deps.writeAgentDefaults ?? writeAgentDefaultsConfig;

  let providers = await readProviders();
  let agentDefaults = readAgentDefaults();
  let providersChanged = false;
  let agentDefaultsChanged = false;

  if (nextPatch.providerId && nextPatch.removeProvider) {
    const removedRecord = resolveRequiredProviderRecord(providers, nextPatch.providerId);
    const nextProviders: UserProvidersConfig = {
      ...providers,
      providers: { ...providers.providers },
    };
    delete nextProviders.providers[nextPatch.providerId];
    const replacement = resolveReplacementProviderAfterRemoval(nextProviders, removedRecord.kind);

    if (removedRecord.kind === "api" && agentDefaults.defaults.api.provider === removedRecord.id) {
      agentDefaults = {
        ...agentDefaults,
        defaults: {
          ...agentDefaults.defaults,
          api: {
            ...agentDefaults.defaults.api,
            provider: replacement.id,
          },
        },
      };
      agentDefaultsChanged = true;
    }

    if (removedRecord.kind === "local" && agentDefaults.defaults.local.provider === removedRecord.id) {
      agentDefaults = {
        ...agentDefaults,
        defaults: {
          ...agentDefaults.defaults,
          local: {
            ...agentDefaults.defaults.local,
            provider: replacement.id,
          },
        },
      };
      agentDefaultsChanged = true;
    }

    providers = nextProviders;
    providersChanged = true;
    await writeProviders(providers);
  }

  if (nextPatch.providerId && nextPatch.provider) {
    const existingRecord = providers.providers[nextPatch.providerId];
    const nextRecord = existingRecord
      ? mergeProviderRecord(existingRecord, nextPatch.provider)
      : resolveProviderSeed(nextPatch.providerId, nextPatch.provider);

    providers = {
      ...providers,
      providers: {
        ...providers.providers,
        [nextPatch.providerId]: nextRecord,
      },
    };
    providersChanged = true;
    await writeProviders(providers);
  }

  if (nextPatch.defaults?.api?.provider) {
    const record = resolveRequiredProviderRecord(providers, nextPatch.defaults.api.provider);
    if (record.kind !== "api") {
      throw new Error(`provider ${record.id} 不是 api provider`);
    }
    agentDefaults = {
      ...agentDefaults,
      activeLane: "api",
      defaults: {
        ...agentDefaults.defaults,
        api: {
          ...agentDefaults.defaults.api,
          provider: record.id,
        },
      },
    };
    agentDefaultsChanged = true;
  }

  if (nextPatch.defaults?.local?.provider) {
    const record = resolveRequiredProviderRecord(providers, nextPatch.defaults.local.provider);
    if (record.kind !== "local") {
      throw new Error(`provider ${record.id} 不是 local provider`);
    }
    agentDefaults = {
      ...agentDefaults,
      activeLane: "local",
      defaults: {
        ...agentDefaults.defaults,
        local: {
          ...agentDefaults.defaults.local,
          provider: record.id,
        },
      },
    };
    agentDefaultsChanged = true;
  }

  if (nextPatch.defaults || agentDefaultsChanged) {
    await writeAgentDefaults(agentDefaults);
  }

  return {
    providers: {
      path: getProvidersConfigPath(),
      exists: true,
      source: "providers.json",
      data: providersChanged ? await readProviders() : providers,
    },
    agentDefaults: {
      path: getAgentDefaultsConfigPath(),
      exists: true,
      source: "agent_defaults.json",
      data: nextPatch.defaults || agentDefaultsChanged ? readAgentDefaults() : agentDefaults,
    },
  };
}

export async function runProbeSettingsProvider(
  request: ProbeSettingsProviderRequest,
  deps: RunProbeSettingsProviderDeps = {},
): Promise<SettingsProviderProbeResult> {
  const nextRequest = normalizeProbeSettingsProviderRequest(request);
  const readProviders = deps.readProviders ?? (async () => readProvidersConfig());
  const writeProviders = deps.writeProviders ?? writeProvidersConfig;
  const probeProvider = deps.probeProvider ?? probeRuntimeProvider;
  const providers = await readProviders();
  const record = resolveRequiredProviderRecord(providers, nextRequest.providerId);
  const mergedRecord = nextRequest.provider
    ? mergeProviderRecord(record, nextRequest.provider)
    : record;

  const result = await probeProvider({
    providerId: mergedRecord.id,
    kind: mergedRecord.kind,
    baseUrl: String(mergedRecord.baseUrl ?? "").trim(),
    apiKey: String(mergedRecord.apiKey ?? "").trim() || undefined,
    modelsListPath: resolveProviderModelsListPath({
      providerId: mergedRecord.id,
      kind: mergedRecord.kind,
      protocol: mergedRecord.protocol,
      baseUrl: mergedRecord.baseUrl,
    }),
  });

  if (result.status === "ok") {
    const nextProviders: UserProvidersConfig = {
      ...providers,
      providers: {
        ...providers.providers,
        [mergedRecord.id]: {
          ...mergedRecord,
          fallbackTextModel:
            normalizeOptionalTrimmedString("provider.fallbackTextModel", mergedRecord.fallbackTextModel)
              ?? result.suggestedTextModel
              ?? resolvePreferredProviderTextModel(mergedRecord),
          models: buildDiscoveredProviderModels(result.models, record.models),
        },
      },
    };
    await writeProviders(nextProviders);
  }

  return result;
}

export async function runReadWorkspaceSettings(
  request: ReadWorkspaceSettingsRequest = {},
): Promise<WorkspaceSettingsEnvelope> {
  const workspacePath = resolveWorkspaceSettingsPath(request.workspacePath);
  const workspaceRoot = getWorkspaceRootFromEnvOrDefault();
  const defaultWorkspacePath = path.join(workspaceRoot, DEFAULT_WORKSPACE_DIRNAME);
  const configPath = getWorkspaceConfigPath(workspacePath);
  const warnings: Diagnostic[] = [];

  let config: WorkspaceConfig = {};
  try {
    config = await readWorkspaceConfigStrict(workspacePath);
  } catch (error) {
    if (error instanceof WorkspaceConfigMutationError) {
      warnings.push({
        code: "WORKSPACE_SETTINGS_CONFIG_READ_FAILED",
        message: "workspace config.json 读取失败，已回落默认 workspace 设置",
        hint: "检查 .msgcode/config.json 是否是合法 JSON",
        details: {
          configPath,
          error: error.message,
        },
      });
    } else {
      throw error;
    }
  }

  let providers = buildDefaultProvidersConfig();
  try {
    providers = readProvidersConfig();
  } catch (error) {
    warnings.push({
      code: "WORKSPACE_SETTINGS_PROVIDERS_READ_FAILED",
      message: "providers.json 读取失败，已回落默认 provider 配置",
      hint: "检查 providers.json 是否是合法 JSON",
      details: {
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  const localProvider = normalizeWorkspaceConfigString(config["provider.local"]);
  const apiProvider = normalizeWorkspaceConfigString(config["provider.api"]);
  const fallbackLocalProvider = await getBranchProvider(workspacePath, "local");
  const fallbackApiProvider = await getBranchProvider(workspacePath, "api");

  return {
    data: {
      workspace: {
        path: configPath,
        exists: existsSync(configPath),
        source: "workspace/.msgcode/config.json",
        workspacePath,
        workspaceRoot,
        defaultWorkspacePath,
        data: {
          provider: {
            local: localProvider,
            api: apiProvider,
            localOptions: buildProviderOptions({
              registry: providers,
              kind: "local",
              selectedValue: localProvider,
              fallbackProviderId: fallbackLocalProvider,
            }),
            apiOptions: buildProviderOptions({
              registry: providers,
              kind: "api",
              selectedValue: apiProvider,
              fallbackProviderId: fallbackApiProvider,
            }),
          },
          runtime: {
            kind: config["runtime.kind"] ?? DEFAULT_WORKSPACE_CONFIG["runtime.kind"],
          },
          agent: {
            conflictMode:
              config["agent.conflict_mode"] ?? DEFAULT_WORKSPACE_CONFIG["agent.conflict_mode"],
          },
          memory: {
            injectEnabled:
              config["memory.inject.enabled"] ?? DEFAULT_WORKSPACE_CONFIG["memory.inject.enabled"],
          },
        },
      },
    },
    warnings,
  };
}

export async function runPatchWorkspaceSettings(
  request: PatchWorkspaceSettingsRequest,
): Promise<WorkspaceSettingsEnvelope> {
  const nextPatch = normalizeWorkspaceSettingsPatch(request);
  const workspacePath = resolveWorkspaceSettingsPath(nextPatch.workspacePath);
  const configPatch: Partial<WorkspaceConfig> = {};

  if (nextPatch.provider) {
    if (typeof nextPatch.provider.local !== "undefined") {
      configPatch["provider.local"] = nextPatch.provider.local;
    }
    if (typeof nextPatch.provider.api !== "undefined") {
      configPatch["provider.api"] = nextPatch.provider.api;
    }
  }

  if (nextPatch.runtime?.kind) {
    configPatch["runtime.kind"] = nextPatch.runtime.kind;
  }

  if (nextPatch.agent?.conflictMode) {
    configPatch["agent.conflict_mode"] = nextPatch.agent.conflictMode;
  }

  if (typeof nextPatch.memory?.injectEnabled === "boolean") {
    configPatch["memory.inject.enabled"] = nextPatch.memory.injectEnabled;
  }

  await saveWorkspaceConfig(workspacePath, configPatch);
  return await runReadWorkspaceSettings({ workspacePath });
}

export async function createMainWindow(entryModuleUrl = import.meta.url) {
  const { BrowserWindow } = await import("electron");
  const { preloadPath } = resolveElectronRuntimePaths(entryModuleUrl);
  const window = new BrowserWindow({
    ...buildMainWindowChromeOptions(),
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    webPreferences: buildElectronWebPreferences(preloadPath),
  });

  // renderer-v2 开发模式：指向 Vite dev server
  if (process.env.MSGCODE_RENDERER_V2_DEV === "1") {
    await window.loadURL(buildRendererV2RouteUrl(entryModuleUrl, "/"));
  } else {
    // 默认：renderer-v2 生产构建
    await window.loadURL(buildRendererV2RouteUrl(entryModuleUrl, "/"));
  }

  window.once("ready-to-show", () => {
    window.show();
  });
  return window;
}

let settingsWindow: BrowserWindow | null = null;

function isBrowserWindow(owner: BrowserWindow | WebContents): owner is BrowserWindow {
  return "webContents" in owner;
}

async function resolveOwnerWindow(owner?: BrowserWindow | WebContents | null): Promise<BrowserWindow | null> {
  if (!owner) {
    return null;
  }
  if (isBrowserWindow(owner)) {
    return owner;
  }
  const { BrowserWindow } = await import("electron");
  return BrowserWindow.fromWebContents(owner);
}

export async function createSettingsWindow(
  entryModuleUrl = import.meta.url,
  options: {
    owner?: BrowserWindow | WebContents | null;
    route?: string;
  } = {},
): Promise<BrowserWindow> {
  const { BrowserWindow } = await import("electron");
  const existingWindow = settingsWindow;
  const route = normalizeSettingsWindowRoute(options.route);

  if (existingWindow && !existingWindow.isDestroyed()) {
    await existingWindow.loadURL(buildRendererV2RouteUrl(entryModuleUrl, route));
    existingWindow.focus();
    return existingWindow;
  }

  const { preloadPath } = resolveElectronRuntimePaths(entryModuleUrl);
  const ownerWindow = await resolveOwnerWindow(options.owner);
  const window = new BrowserWindow({
    width: 727,
    height: 664,
    minWidth: 727,
    minHeight: 664,
    show: false,
    title: "Settings",
    backgroundColor: "#ffffff",
    parent: ownerWindow ?? undefined,
    webPreferences: buildElectronWebPreferences(preloadPath),
  });

  settingsWindow = window;
  await window.loadURL(buildRendererV2RouteUrl(entryModuleUrl, route));
  window.once("ready-to-show", () => {
    window.show();
  });
  window.on("closed", () => {
    if (settingsWindow === window) {
      settingsWindow = null;
    }
  });
  return window;
}

export async function startElectronRuntime(entryModuleUrl = import.meta.url): Promise<void> {
  const { app, BrowserWindow, ipcMain } = await import("electron");
  applyElectronDebugSwitches(app);

  const openWindow = async (): Promise<void> => {
    const allWindows = BrowserWindow.getAllWindows();
    if (allWindows.length > 0) {
      allWindows[0]?.focus();
      return;
    }
    await createMainWindow(entryModuleUrl);
  };

  await app.whenReady();
  await ensureElectronGlobalConfigReady();
  ipcMain.handle(getThreadSurfaceReadChannel(), async (_event, request: ThreadSurfaceRunCommandRequest) => {
    return await runThreadSurfaceCommand(request);
  });
  ipcMain.handle(getSendThreadInputChannel(), async (_event, request: SendThreadInputRequest) => {
    const notify = (payload: ThreadUpdateEventPayload): void => {
      notifyThreadUpdatedWindows(BrowserWindow.getAllWindows(), payload);
    };
    await runSendThreadInput(request, {
      afterSpawn(child, nextRequest, persisted) {
        bindThreadUpdateNotifications(child, nextRequest, persisted, notify);
      },
    });
  });
  ipcMain.handle(getShowPathInFinderChannel(), async (_event, request: ShowPathInFinderRequest) => {
    await runShowPathInFinder(request);
  });
  ipcMain.handle(getOpenSettingsWindowChannel(), async (event, request?: OpenSettingsWindowRequest) => {
    await createSettingsWindow(entryModuleUrl, {
      owner: event.sender,
      route: request?.route,
    });
  });
  ipcMain.handle(getCreateWorkspaceChannel(), async (_event, request?: CreateWorkspaceRequest) => {
    return await runCreateWorkspace(request);
  });
  ipcMain.handle(getCreateThreadChannel(), async (_event, request: CreateThreadRequest) => {
    return await runCreateThread(request);
  });
  ipcMain.handle(getSetWorkspaceMemoryEnabledChannel(), async (_event, request: SetWorkspaceMemoryEnabledRequest) => {
    await runSetWorkspaceMemoryEnabled(request);
  });
  ipcMain.handle(getPatchGlobalSettingsChannel(), async (_event, request: PatchGlobalSettingsRequest) => {
    return await runPatchGlobalSettings(request);
  });
  ipcMain.handle(getPatchSettingsProvidersChannel(), async (_event, request: PatchSettingsProvidersRequest) => {
    return await runPatchSettingsProviders(request);
  });
  ipcMain.handle(getProbeSettingsProviderChannel(), async (_event, request: ProbeSettingsProviderRequest) => {
    return await runProbeSettingsProvider(request);
  });
  ipcMain.handle(getReadWorkspaceSettingsChannel(), async (_event, request: ReadWorkspaceSettingsRequest) => {
    return await runReadWorkspaceSettings(request);
  });
  ipcMain.handle(getPatchWorkspaceSettingsChannel(), async (_event, request: PatchWorkspaceSettingsRequest) => {
    return await runPatchWorkspaceSettings(request);
  });
  await openWindow();

  app.on("activate", () => {
    void openWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

if (typeof process.versions.electron === "string" && process.argv[1]?.endsWith("main.js")) {
  void startElectronRuntime();
}
