import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import type { BrowserWindow, WebContents } from "electron";
import { resolveRuntimeEntry } from "../runtime/runtime-entry.js";
import {
  buildDefaultProviderRegistry,
  readProviderRegistry,
  type ProviderKind,
  type ProviderRegistry,
} from "../config/providers.js";
import {
  getSettingsPath,
  patchSettings,
  type Settings,
} from "../config/settings.js";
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
  getPatchWorkspaceSettingsChannel,
  getReadWorkspaceSettingsChannel,
  getSendThreadInputChannel,
  getShowPathInFinderChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getThreadSurfaceReadChannel,
  getThreadUpdateChannel,
  type PatchGlobalSettingsRequest,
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
import {
  createThread as createThreadFromRuntime,
  sendThreadInput as sendThreadInputFromRuntime,
  type PersistedThreadInput,
} from "../runtime/thread-input.js";
import { createWorkspace as createWorkspaceFromRuntime } from "../runtime/workspace-tree-surface.js";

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
  spawnChild?: (
    command: string,
    args: string[],
    options: {
      cwd: string;
      env: NodeJS.ProcessEnv;
      stdio: "ignore";
      detached: true;
    },
  ) => DetachedThreadInputChildLike;
  afterSpawn?: (
    child: DetachedThreadInputChildLike,
    request: SendThreadInputRequest,
    persisted: PersistedThreadInput | null,
  ) => void;
  env?: NodeJS.ProcessEnv;
  nodePath?: string;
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

interface WorkspaceSettingsSelectOption {
  value: string;
  label: string;
}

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
  return value.trim();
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
  registry: ProviderRegistry,
  providerId: string | undefined,
): string | undefined {
  const normalized = normalizeWorkspaceConfigString(providerId);
  if (!normalized) {
    return undefined;
  }
  return registry.providers[normalized]?.label ?? normalized;
}

function buildProviderFallbackOption(
  registry: ProviderRegistry,
  kind: ProviderKind,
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
  registry: ProviderRegistry;
  kind: ProviderKind;
  selectedValue: string;
  fallbackProviderId?: string;
}): WorkspaceSettingsSelectOption[] {
  const options = [
    buildProviderFallbackOption(params.registry, params.kind, params.fallbackProviderId),
    ...Object.values(params.registry.providers)
      .filter((provider) => provider.kind === params.kind)
      .sort((left, right) => left.label.localeCompare(right.label, "zh-CN"))
      .map((provider) => ({
        value: provider.id,
        label: provider.label,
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

export async function runThreadSurfaceCommand(
  request: ThreadSurfaceRunCommandRequest,
  options?: { env?: NodeJS.ProcessEnv; nodePath?: string },
): Promise<unknown> {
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
  const persistUserTurn = deps.persistUserTurn ?? sendThreadInputFromRuntime;
  const spawnChild =
    deps.spawnChild ??
    ((command, args, options) => spawn(command, args, options));

  const persisted = (await persistUserTurn(request)) ?? null;
  const command = buildSendThreadInputCliCommand(request, {
    env: deps.env,
    nodePath: deps.nodePath,
  });
  const child = spawnChild(command.command, command.args, {
    cwd: command.cwd,
    env: deps.env ?? process.env,
    stdio: "ignore",
    detached: true,
  });
  deps.afterSpawn?.(child, request, persisted);
  child.unref();
}

export async function runCreateWorkspace(
  request: CreateWorkspaceRequest = {},
): Promise<unknown> {
  return await createWorkspaceFromRuntime(request);
}

export async function runCreateThread(
  request: CreateThreadRequest,
): Promise<unknown> {
  return await createThreadFromRuntime(request);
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

  let providerRegistry = buildDefaultProviderRegistry();
  try {
    providerRegistry = await readProviderRegistry();
  } catch (error) {
    warnings.push({
      code: "WORKSPACE_SETTINGS_PROVIDER_REGISTRY_READ_FAILED",
      message: "providers.json 读取失败，已回落默认 provider 列表",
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
              registry: providerRegistry,
              kind: "local",
              selectedValue: localProvider,
              fallbackProviderId: fallbackLocalProvider,
            }),
            apiOptions: buildProviderOptions({
              registry: providerRegistry,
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
