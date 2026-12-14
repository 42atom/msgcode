import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, watch, type FSWatcher } from "node:fs";
import type { BrowserWindow, MenuItemConstructorOptions, Tray as ElectronTray, WebContents } from "electron";
import { resolveRuntimeEntry } from "../runtime/runtime-entry.js";
import { buildMissingWorkspaceError } from "../cli/appliance-common.js";
import { createEnvelope, getWorkspacePath } from "../cli/command-runner.js";
import {
  findProviderDefaultFallbackModel,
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
  buildDefaultRuntimeGlobalConfig,
  buildSeedProviderModels,
  getAgentDefaultsConfigPath,
  getProvidersConfigPath,
  getRuntimeGlobalConfigPath,
  readAgentDefaultsConfig,
  readProvidersConfig,
  readRuntimeGlobalConfig,
  resolvePrimaryProviderApiKey,
  writeProvidersConfig,
  writeAgentDefaultsConfig,
  writeRuntimeGlobalConfig,
  type UserAgentDefaultsConfig,
  type UserProviderKeyRecord,
  type UserProviderRecord,
  type UserProvidersConfig,
  type UserRuntimeGlobalConfig,
} from "../config/user-config.js";
import { getMsgcodeConfigDir } from "../config/config-root.js";
import { probeRuntimeProvider, type RuntimeProviderProbeResult } from "../capabilities.js";
import { normalizeChatId } from "../channels/chat-id.js";
import {
  DEFAULT_WORKSPACE_CONFIG,
  getBranchProvider,
  readWorkspaceConfigStrict,
  saveWorkspaceConfig,
  WorkspaceConfigMutationError,
  type WorkspaceConfig,
} from "../config/workspace.js";
import {
  deleteRoute,
  getRoutesFilePathForDisplay,
  loadRoutes,
  resolveRouteExternalChatId,
  setRoute,
  type RouteEntry,
  type RouteStoreData,
} from "../routes/store.js";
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
  getPatchRuntimeGlobalWorkspaceChannel,
  getPatchSettingsCapabilityPreferencesChannel,
  getPatchSettingsIdentityChannel,
  getPatchSettingsChannelsFeishuBindingChannel,
  getPatchSettingsChannelsFeishuChannel,
  getProbeSettingsProviderChannel,
  getPatchSettingsProvidersChannel,
  getPatchThreadRuntimeChannel,
  getPatchWorkspaceCapabilityChannel,
  getPatchWorkspaceSettingsChannel,
  getReadWorkspaceSettingsChannel,
  getSendThreadInputChannel,
  getShowPathInFinderChannel,
  getSetWorkspaceMemoryEnabledChannel,
  getThreadSurfaceReadChannel,
  getThreadUpdateChannel,
  type PatchGlobalSettingsRequest,
  type PatchRuntimeGlobalWorkspaceRequest,
  type PatchSettingsCapabilityPreferencesRequest,
  type PatchSettingsIdentityRequest,
  type PatchSettingsChannelsFeishuBindingRequest,
  type PatchSettingsChannelsFeishuRequest,
  type ProbeSettingsProviderRequest,
  type PatchSettingsProvidersRequest,
  type PatchThreadRuntimeRequest,
  type PatchWorkspaceCapabilityRequest,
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
import { readSettingsChannelsSurface } from "../runtime/settings-channels-surface.js";
import { readSettingsIdentitySurface } from "../runtime/settings-identity-surface.js";
import { readSettingsGlobalSurface } from "../runtime/settings-global-surface.js";
import { ensureWorkspaceIdentity } from "../runtime/workspace-locator.js";
import { readWorkspacePeopleSurface } from "../runtime/workspace-people-surface.js";
import { readWorkspaceCapabilitySurface, saveWorkspaceCapabilityModel } from "../runtime/workspace-capabilities.js";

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

export function buildSettingsWindowChromeOptions(_platform: NodeJS.Platform = process.platform): {
  backgroundColor: string;
} {
  return {
    backgroundColor: "#f3f4f6",
  };
}

export function resolveSettingsWindowBounds(): {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
} {
  return {
    width: 1180,
    height: 820,
    minWidth: 980,
    minHeight: 680,
  };
}

export interface WindowBoundsLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ElectronDaemonMenuStatus = "starting" | "running" | "error" | "stopped";

export interface ElectronDaemonMenuState {
  status: ElectronDaemonMenuStatus;
  detail?: string;
}

export interface ElectronStartupGatePlan {
  route: "/" | "/onboarding";
  requiresDaemon: boolean;
  daemonState: ElectronDaemonMenuState;
}

export interface ElectronDaemonMenuHandlers {
  openWorkbench: () => void;
  openSettings: () => void;
  restartDaemon: () => void;
  stopDaemon: () => void;
  quitShell: () => void;
}

//// 主窗启动时固定回主屏，避免外接显示器断开后窗口落在失效坐标
export function resolvePrimaryDisplayCenteredBounds(
  workArea: WindowBoundsLike,
  requested: Pick<WindowBoundsLike, "width" | "height">,
): WindowBoundsLike {
  const width = Math.min(requested.width, workArea.width);
  const height = Math.min(requested.height, workArea.height);

  return {
    width,
    height,
    x: workArea.x + Math.max(0, Math.floor((workArea.width - width) / 2)),
    y: workArea.y + Math.max(0, Math.floor((workArea.height - height) / 2)),
  };
}

export function resolveElectronDaemonStatusLabel(status: ElectronDaemonMenuStatus): string {
  switch (status) {
    case "running":
      return "运行中";
    case "error":
      return "异常";
    case "stopped":
      return "已停止";
    default:
      return "启动中";
  }
}

export function normalizeElectronDaemonMenuDetail(detail?: string): string | null {
  const normalized = detail?.trim();
  if (!normalized) {
    return null;
  }
  return normalized.length > 96 ? `${normalized.slice(0, 93)}...` : normalized;
}

export function resolveElectronStartupGatePlan(gate: { ready: boolean }): ElectronStartupGatePlan {
  if (!gate.ready) {
    return {
      route: "/onboarding",
      requiresDaemon: false,
      daemonState: {
        status: "stopped",
        detail: "等待 first-run 配置完成。",
      },
    };
  }

  return {
    route: "/",
    requiresDaemon: true,
    daemonState: {
      status: "starting",
      detail: "正在等待 daemon ready…",
    },
  };
}

export function buildElectronDaemonMenuTemplate(
  state: ElectronDaemonMenuState,
  handlers: ElectronDaemonMenuHandlers,
): MenuItemConstructorOptions[] {
  const detail = normalizeElectronDaemonMenuDetail(state.detail);
  return [
    {
      label: "打开主窗口",
      enabled: state.status === "running",
      click: handlers.openWorkbench,
    },
    {
      label: "打开设置",
      click: handlers.openSettings,
    },
    { type: "separator" },
    {
      label: "查看状态",
      enabled: false,
    },
    {
      label: `状态：${resolveElectronDaemonStatusLabel(state.status)}`,
      enabled: false,
    },
    ...(detail
      ? [
          {
            label: `详情：${detail}`,
            enabled: false,
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    { type: "separator" },
    {
      label: "重启 Agata",
      click: handlers.restartDaemon,
    },
    {
      label: "停止 Agata",
      enabled: state.status !== "stopped",
      click: handlers.stopDaemon,
    },
    { type: "separator" },
    {
      label: "退出界面",
      click: handlers.quitShell,
    },
  ];
}

export function resolveElectronTrayIconPath(
  entryModuleUrl = import.meta.url,
  resourcesPath: string | null = typeof process.resourcesPath === "string" ? process.resourcesPath : null,
): string | null {
  const bundledAssetPaths = resourcesPath
    ? [
      path.join(resourcesPath, "topbar-icon.png"),
      path.join(resourcesPath, "topbar-icon.svg"),
    ]
    : [];
  for (const bundledAssetPath of bundledAssetPaths) {
    if (existsSync(bundledAssetPath)) {
      return bundledAssetPath;
    }
  }

  const runtimeDir = path.dirname(fileURLToPath(entryModuleUrl));
  const workspaceAssetPaths = [
    path.join(runtimeDir, "..", "..", "assets", "desktop", "tray", "topbar-icon.png"),
    path.join(runtimeDir, "..", "..", "assets", "desktop", "tray", "topbar-icon.svg"),
  ];
  for (const workspaceAssetPath of workspaceAssetPaths) {
    if (existsSync(workspaceAssetPath)) {
      return workspaceAssetPath;
    }
  }

  return null;
}

export function buildElectronDaemonTrayImageDataUrl(
  entryModuleUrl = import.meta.url,
  resourcesPath: string | null = typeof process.resourcesPath === "string" ? process.resourcesPath : null,
): string {
  const trayIconPath = (
    resourcesPath && existsSync(path.join(resourcesPath, "topbar-icon.svg"))
      ? path.join(resourcesPath, "topbar-icon.svg")
      : path.join(path.dirname(fileURLToPath(entryModuleUrl)), "..", "..", "assets", "desktop", "tray", "topbar-icon.svg")
  );
  if (!trayIconPath) {
    throw new Error("Missing Electron tray icon: Resources/topbar-icon.svg");
  }
  if (!existsSync(trayIconPath)) {
    throw new Error("Missing Electron tray icon: Resources/topbar-icon.svg");
  }
  const svg = readFileSync(trayIconPath, "utf8");
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

type ElectronTrayImageLike<T> = {
  resize(size: { width: number; height: number }): T;
  setTemplateImage(flag: boolean): void;
};

export function finalizeElectronTrayImage<T extends ElectronTrayImageLike<T>>(image: T): T {
  const resizedImage = image.resize({ width: 18, height: 18 });
  resizedImage.setTemplateImage(true);
  return resizedImage;
}

export function normalizeSettingsWindowRoute(
  route?: string,
): "/settings" | "/settings/capabilities" | "/settings/my-identity" | "/settings/workspace" | "/settings/channels/feishu" | "/settings/channels/telegram" | "/settings/channels/discord" {
  if (
    route === "/settings/capabilities"
    || route === "/settings/my-identity"
    || route === "/settings/workspace"
    || route === "/settings/channels/feishu"
    || route === "/settings/channels/telegram"
    || route === "/settings/channels/discord"
  ) {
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

export function revealElectronWindow(window: {
  isMinimized?: () => boolean;
  restore?: () => void;
  show: () => void;
  focus: () => void;
}): void {
  if (window.isMinimized?.() === true) {
    window.restore?.();
  }

  window.show();
  window.focus();
}

export async function loadElectronWindowRoute(window: {
  once: (event: "ready-to-show", listener: () => void) => void;
  loadURL: (url: string) => Promise<unknown>;
  isVisible?: () => boolean;
  isMinimized?: () => boolean;
  restore?: () => void;
  show: () => void;
  focus: () => void;
}, url: string): Promise<void> {
  window.once("ready-to-show", () => {
    revealElectronWindow(window);
  });

  await window.loadURL(url);

  if (window.isVisible?.() !== true) {
    revealElectronWindow(window);
  }
}

export async function ensureElectronDaemonReady(
  env: NodeJS.ProcessEnv = process.env,
  deps: {
    platform?: NodeJS.Platform;
    readLaunchAgentRuntime?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<{ status: string; detail?: string }>;
    restartLaunchAgent?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<{ status: string; detail?: string }>;
    ensureLaunchAgentStarted?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<{ status: string; detail?: string }>;
    readLastDaemonErrorLine?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<string | null>;
    readDaemonReadyState?: () => Promise<{ pid: number } | null>;
    sleep?: (ms: number) => Promise<void>;
    readyTimeoutMs?: number;
  } = {},
): Promise<void> {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") {
    return;
  }

  const readRuntime = deps.readLaunchAgentRuntime
    ?? (await import("../runtime/launchd.js")).readLaunchAgentRuntime;
  const restartAgent = deps.restartLaunchAgent
    ?? (await import("../runtime/launchd.js")).restartLaunchAgent;
  const ensureStarted = deps.ensureLaunchAgentStarted
    ?? (await import("../runtime/launchd.js")).ensureLaunchAgentStarted;
  const readLastError = deps.readLastDaemonErrorLine
    ?? (await import("../runtime/launchd.js")).readLastDaemonErrorLine;
  const readReadyState = deps.readDaemonReadyState
    ?? (await import("../runtime/singleton.js")).readDaemonReadyState;
  const sleep = deps.sleep
    ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const waitForReady = async (timeoutMs: number): Promise<boolean> => {
    const readyDeadline = Date.now() + timeoutMs;
    while (Date.now() < readyDeadline) {
      const ready = await readReadyState();
      if (ready?.pid) {
        return true;
      }
      await sleep(150);
    }
    return false;
  };

  const current = await readRuntime(env);
  if (current.status === "running") {
    if (await waitForReady(1_000)) {
      return;
    }

    const runtime = await restartAgent(env);
    if (runtime.status !== "running") {
      throw new Error(`msgcode daemon failed to restart: ${runtime.detail ?? runtime.status}`);
    }
  } else {
    const runtime = await ensureStarted(env);
    if (runtime.status !== "running") {
      throw new Error(`msgcode daemon failed to start: ${runtime.detail ?? runtime.status}`);
    }
  }

  //// wait until daemon writes explicit ready truth
  if (await waitForReady(deps.readyTimeoutMs ?? 5_000)) {
    return;
  }

  const runtime = await readRuntime(env);
  const lastError = await readLastError(env);
  throw new Error(
    `msgcode daemon failed to become ready: ${lastError ?? runtime.detail ?? runtime.status}`,
  );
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

interface RunPatchSettingsChannelsFeishuDeps {
  readRuntimeGlobal?: () => UserRuntimeGlobalConfig;
  writeRuntimeGlobal?: (config: UserRuntimeGlobalConfig) => Promise<void>;
}

interface RunPatchSettingsIdentityDeps {
  readRuntimeGlobal?: () => UserRuntimeGlobalConfig;
  writeRuntimeGlobal?: (config: UserRuntimeGlobalConfig) => Promise<void>;
}

interface RunPatchSettingsCapabilityPreferencesDeps {
  readAgentDefaults?: () => UserAgentDefaultsConfig;
  writeAgentDefaults?: (config: UserAgentDefaultsConfig) => Promise<void>;
}

interface RunPatchSettingsChannelsFeishuBindingDeps {
  loadRoutes?: () => RouteStoreData;
  saveRouteEntry?: (chatGuid: string, entry: RouteEntry) => void;
  removeRouteEntry?: (chatGuid: string) => void;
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

export interface SettingsRuntimeGlobalSurfaceFile {
  path: string;
  exists: true;
  source: "runtime_global.json";
  data: UserRuntimeGlobalConfig;
}

export interface SettingsRoutesSurfaceFile {
  path: string;
  exists: true;
  source: "routes.json";
  data: RouteStoreData;
}

export interface SettingsChannelsFeishuPatchResult {
  runtimeGlobal: SettingsRuntimeGlobalSurfaceFile;
}

export interface SettingsIdentityPatchResult {
  runtimeGlobal: SettingsRuntimeGlobalSurfaceFile;
}

export interface SettingsCapabilityPreferencesPatchResult {
  agentDefaults: SettingsAgentDefaultsSurfaceFile;
}

export interface SettingsChannelsFeishuBindingPatchResult {
  routes: SettingsRoutesSurfaceFile;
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
    "language",
    "appearance",
    "notifications",
    "input",
    "window",
  ]);

  const patch: PatchGlobalSettingsRequest = {};
  let hasChanges = false;

  const language = normalizeOptionalEnum("global settings patch.language", request.language, [
    "zh",
    "en",
  ]);
  if (language) {
    patch.language = language;
    hasChanges = true;
  }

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

function normalizeOptionalStringList(scope: string, value: unknown): string[] | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new Error(`${scope} must be a string[]`);
  }
  const normalized: string[] = [];
  value.forEach((entry, index) => {
    if (typeof entry !== "string") {
      throw new Error(`${scope}[${index}] must be a string`);
    }
    const trimmed = entry.trim();
    if (trimmed) {
      normalized.push(trimmed);
    }
  });
  return normalized;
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
  const fallbackTextModel = normalizeOptionalTrimmedString(
    `provider.${providerId}.fallbackTextModel`,
    providerPatch.fallbackTextModel,
  ) ?? findProviderDefaultFallbackModel({ providerId, kind });
  const apiKeys = (providerPatch.apiKeys ?? []).map((entry) => ({
    id: entry.id,
    label: entry.label ?? entry.id,
    apiKey: entry.apiKey ?? "",
    enabled: entry.enabled !== false,
  }));
  const patchedModels = buildPatchedProviderModels(providerPatch.models, {});

  return {
    id: providerId,
    name: name.trim(),
    kind,
    protocol,
    baseUrl,
    apiKeys,
    enabled: typeof providerPatch.enabled === "boolean" ? providerPatch.enabled : Boolean(catalogEntry?.builtin),
    fallbackTextModel,
    models: Object.keys(patchedModels).length > 0 ? patchedModels : buildSeedProviderModels(providerId),
  };
}

function mergeProviderRecord(
  record: UserProviderRecord,
  providerPatch: NonNullable<PatchSettingsProvidersRequest["provider"]>,
): UserProviderRecord {
  const nextKind = providerPatch.kind ?? record.kind;
  const apiKeys = typeof providerPatch.apiKeys !== "undefined"
    ? providerPatch.apiKeys.map((entry) => ({
      id: entry.id,
      label: entry.label ?? entry.id,
      apiKey: entry.apiKey ?? "",
      enabled: entry.enabled !== false,
    }))
    : record.apiKeys ?? [];
  return {
    ...record,
    id: record.id,
    name: typeof providerPatch.name !== "undefined" ? providerPatch.name : record.name,
    kind: nextKind,
    protocol: providerPatch.protocol ?? record.protocol,
    baseUrl: typeof providerPatch.baseUrl !== "undefined" ? providerPatch.baseUrl : record.baseUrl,
    apiKeys,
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

function normalizeProviderApiKeysPatch(
  scope: string,
  value: unknown,
): UserProviderKeyRecord[] | undefined {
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
    assertAllowedKeys(`${scope}[${index}]`, entry, ["id", "label", "apiKey", "enabled"]);
    const id = normalizeOptionalTrimmedString(`${scope}[${index}].id`, entry.id);
    if (!id) {
      throw new Error(`${scope}[${index}].id must be a non-empty string`);
    }
    const label = normalizeOptionalTrimmedString(`${scope}[${index}].label`, entry.label);
    const apiKey = normalizeOptionalTextField(`${scope}[${index}].apiKey`, entry.apiKey) ?? "";
    const enabled = normalizeOptionalBoolean(`${scope}[${index}].enabled`, entry.enabled);

    return {
      id,
      label: label ?? id,
      apiKey,
      enabled: typeof enabled === "boolean" ? enabled : true,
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
      "apiKeys",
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

    const apiKeys = normalizeProviderApiKeysPatch("provider.apiKeys", request.provider.apiKeys);
    if (typeof apiKeys !== "undefined") {
      providerPatch.apiKeys = apiKeys;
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
    "persistModels",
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
  const persistModels = normalizeOptionalBoolean(
    "settings provider probe.persistModels",
    request.persistModels,
  );
  if (typeof persistModels === "boolean") {
    probeRequest.persistModels = persistModels;
  }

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
      "apiKeys",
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
    const apiKeys = normalizeProviderApiKeysPatch("provider probe.apiKeys", request.provider.apiKeys);
    if (typeof apiKeys !== "undefined") {
      providerPatch.apiKeys = apiKeys;
    }
    const enabled = normalizeOptionalBoolean("provider probe.enabled", request.provider.enabled);
    if (typeof enabled === "boolean") {
      providerPatch.enabled = enabled;
    }
    const fallbackTextModel = normalizeOptionalTextField(
      "provider probe.fallbackTextModel",
      request.provider.fallbackTextModel,
    );
    if (typeof fallbackTextModel !== "undefined") {
      providerPatch.fallbackTextModel = fallbackTextModel;
    }
    const models = normalizeProviderModelsPatch("provider probe.models", request.provider.models);
    if (typeof models !== "undefined") {
      providerPatch.models = models;
    }

    if (Object.keys(providerPatch).length > 0) {
      probeRequest.provider = providerPatch;
    }
  }

  return probeRequest;
}

export function normalizeSettingsChannelsFeishuPatch(
  request: PatchSettingsChannelsFeishuRequest,
): PatchSettingsChannelsFeishuRequest {
  if (!isPlainObject(request)) {
    throw new Error("Feishu settings patch requires an object request");
  }

  assertAllowedKeys("feishu settings patch", request, [
    "enabled",
    "appId",
    "appSecret",
    "encryptKey",
    "allowAll",
  ]);

  const patch: PatchSettingsChannelsFeishuRequest = {};
  let hasChanges = false;

  const enabled = normalizeOptionalBoolean("feishu.enabled", request.enabled);
  if (typeof enabled === "boolean") {
    patch.enabled = enabled;
    hasChanges = true;
  }

  const appId = normalizeOptionalTextField("feishu.appId", request.appId);
  if (typeof appId !== "undefined") {
    patch.appId = appId;
    hasChanges = true;
  }

  const appSecret = normalizeOptionalTextField("feishu.appSecret", request.appSecret);
  if (typeof appSecret !== "undefined") {
    patch.appSecret = appSecret;
    hasChanges = true;
  }

  const encryptKey = normalizeOptionalTextField("feishu.encryptKey", request.encryptKey);
  if (typeof encryptKey !== "undefined") {
    patch.encryptKey = encryptKey;
    hasChanges = true;
  }

  const allowAll = normalizeOptionalBoolean("feishu.allowAll", request.allowAll);
  if (typeof allowAll === "boolean") {
    patch.allowAll = allowAll;
    hasChanges = true;
  }

  if (!hasChanges) {
    throw new Error("Feishu settings patch requires at least one supported field");
  }

  return patch;
}

export function normalizeSettingsIdentityPatch(
  request: PatchSettingsIdentityRequest,
): PatchSettingsIdentityRequest {
  if (!isPlainObject(request)) {
    throw new Error("Settings identity patch requires an object request");
  }

  assertAllowedKeys("settings identity patch", request, ["owner"]);

  if (!isPlainObject(request.owner)) {
    throw new Error("settings identity patch requires owner object");
  }

  assertAllowedKeys("settings identity owner", request.owner, ["identifiers", "primaryIds"]);

  const patch: PatchSettingsIdentityRequest = {};
  const ownerPatch: NonNullable<PatchSettingsIdentityRequest["owner"]> = {};
  let hasChanges = false;

  const identifiers = normalizeIdentityOwnerIdentifiers(request.owner.identifiers);
  if (typeof identifiers !== "undefined") {
    ownerPatch.identifiers = identifiers;
    hasChanges = true;
  }

  if (typeof request.owner.primaryIds !== "undefined") {
    if (!isPlainObject(request.owner.primaryIds)) {
      throw new Error("owner.primaryIds must be an object");
    }
    assertAllowedKeys("owner.primaryIds", request.owner.primaryIds, [
      "imessage",
      "feishu",
      "telegram",
      "discord",
    ]);
    const primaryIds: NonNullable<PatchSettingsIdentityRequest["owner"]>["primaryIds"] = {};
    const imessage = normalizeOptionalStringList("owner.primaryIds.imessage", request.owner.primaryIds.imessage);
    if (typeof imessage !== "undefined") {
      primaryIds.imessage = imessage;
      hasChanges = true;
    }
    const feishu = normalizeOptionalStringList("owner.primaryIds.feishu", request.owner.primaryIds.feishu);
    if (typeof feishu !== "undefined") {
      primaryIds.feishu = feishu;
      hasChanges = true;
    }
    const telegram = normalizeOptionalStringList("owner.primaryIds.telegram", request.owner.primaryIds.telegram);
    if (typeof telegram !== "undefined") {
      primaryIds.telegram = telegram;
      hasChanges = true;
    }
    const discord = normalizeOptionalStringList("owner.primaryIds.discord", request.owner.primaryIds.discord);
    if (typeof discord !== "undefined") {
      primaryIds.discord = discord;
      hasChanges = true;
    }
    if (Object.keys(primaryIds).length > 0) {
      ownerPatch.primaryIds = primaryIds;
    }
  }

  if (!hasChanges) {
    throw new Error("Settings identity patch requires at least one supported field");
  }

  patch.owner = ownerPatch;
  return patch;
}

export function normalizeSettingsCapabilityPreferencesPatch(
  request: PatchSettingsCapabilityPreferencesRequest,
): PatchSettingsCapabilityPreferencesRequest {
  if (!isPlainObject(request)) {
    throw new Error("Settings capability preferences patch requires an object request");
  }

  assertAllowedKeys("settings capability preferences patch", request, ["capabilities"]);

  if (!isPlainObject(request.capabilities)) {
    throw new Error("settings capability preferences patch requires capabilities object");
  }

  assertAllowedKeys("settings capability preferences", request.capabilities, ["brain", "vision"]);

  const normalizeCandidates = (
    capabilityId: "brain" | "vision",
    value: unknown,
  ): Array<{ providerId: string; modelId: string; enabled: boolean }> => {
    if (!Array.isArray(value)) {
      throw new Error(`capabilities.${capabilityId}.candidates 必须是数组`);
    }
    const seen = new Set<string>();
    return value.map((entry, index) => {
      if (!isPlainObject(entry)) {
        throw new Error(`capabilities.${capabilityId}.candidates[${index}] 必须是对象`);
      }
      assertAllowedKeys(`capabilities.${capabilityId}.candidates[${index}]`, entry, [
        "providerId",
        "modelId",
        "enabled",
      ]);
      const providerId = normalizeOptionalTrimmedString(
        `capabilities.${capabilityId}.candidates[${index}].providerId`,
        entry.providerId,
      );
      const modelId = normalizeOptionalTrimmedString(
        `capabilities.${capabilityId}.candidates[${index}].modelId`,
        entry.modelId,
      );
      if (!providerId || !modelId) {
        throw new Error(`capabilities.${capabilityId}.candidates[${index}] 缺少 providerId/modelId`);
      }
      const dedupeKey = `${providerId}::${modelId}`;
      if (seen.has(dedupeKey)) {
        throw new Error(`capabilities.${capabilityId}.candidates 存在重复候选: ${providerId}/${modelId}`);
      }
      seen.add(dedupeKey);
      return {
        providerId,
        modelId,
        enabled: normalizeOptionalBoolean(
          `capabilities.${capabilityId}.candidates[${index}].enabled`,
          entry.enabled,
        ) ?? true,
      };
    });
  };

  const patch: PatchSettingsCapabilityPreferencesRequest = { capabilities: {} };
  let hasChanges = false;

  if (typeof request.capabilities.brain !== "undefined") {
    if (!isPlainObject(request.capabilities.brain)) {
      throw new Error("capabilities.brain 必须是对象");
    }
    assertAllowedKeys("capabilities.brain", request.capabilities.brain, ["candidates"]);
    patch.capabilities!.brain = {
      candidates: normalizeCandidates("brain", request.capabilities.brain.candidates),
    };
    hasChanges = true;
  }

  if (typeof request.capabilities.vision !== "undefined") {
    if (!isPlainObject(request.capabilities.vision)) {
      throw new Error("capabilities.vision 必须是对象");
    }
    assertAllowedKeys("capabilities.vision", request.capabilities.vision, ["candidates"]);
    patch.capabilities!.vision = {
      candidates: normalizeCandidates("vision", request.capabilities.vision.candidates),
    };
    hasChanges = true;
  }

  if (!hasChanges) {
    throw new Error("Settings capability preferences patch requires at least one supported field");
  }

  return patch;
}

export function normalizeSettingsChannelsFeishuBindingPatch(
  request: PatchSettingsChannelsFeishuBindingRequest,
): PatchSettingsChannelsFeishuBindingRequest {
  if (!isPlainObject(request)) {
    throw new Error("Feishu binding patch requires an object request");
  }

  assertAllowedKeys("feishu binding patch", request, [
    "chatGuid",
    "workspacePath",
    "status",
    "unbind",
  ]);

  const chatGuid = normalizeOptionalTrimmedString("feishu binding.chatGuid", request.chatGuid);
  if (!chatGuid) {
    throw new Error("Feishu binding patch requires a non-empty chatGuid");
  }
  if (!chatGuid.startsWith("feishu:")) {
    throw new Error("Feishu binding patch only accepts feishu:* chatGuid");
  }

  const patch: PatchSettingsChannelsFeishuBindingRequest = { chatGuid };
  const unbind = normalizeOptionalBoolean("feishu binding.unbind", request.unbind);
  if (typeof unbind === "boolean") {
    patch.unbind = unbind;
  }

  const workspacePath = normalizeOptionalTrimmedString(
    "feishu binding.workspacePath",
    request.workspacePath,
  );
  if (typeof workspacePath !== "undefined") {
    patch.workspacePath = workspacePath;
  }

  const status = normalizeOptionalEnum("feishu binding.status", request.status, [
    "active",
    "paused",
    "archived",
  ]) as RouteEntry["status"] | undefined;
  if (typeof status !== "undefined") {
    patch.status = status;
  }

  if (patch.unbind === true) {
    return patch;
  }

  if (!patch.workspacePath) {
    throw new Error("Feishu binding patch requires workspacePath when unbind=false");
  }

  return patch;
}

function isIdentityEmailIdentifier(value: string): boolean {
  return value.includes("@");
}

function isIdentityPhoneIdentifier(value: string): boolean {
  return /\d/.test(value) && !isIdentityEmailIdentifier(value);
}

function normalizeIdentityOwnerIdentifiers(value: unknown): string[] | undefined {
  const identifiers = normalizeOptionalStringList("owner.identifiers", value);
  if (typeof identifiers === "undefined") {
    return undefined;
  }

  let email: string | undefined;
  let phone: string | undefined;
  for (const identifier of identifiers) {
    if (isIdentityEmailIdentifier(identifier)) {
      if (email) {
        throw new Error("owner.identifiers 只允许一个邮箱");
      }
      email = identifier;
      continue;
    }
    if (isIdentityPhoneIdentifier(identifier)) {
      if (phone) {
        throw new Error("owner.identifiers 只允许一个手机");
      }
      phone = identifier;
      continue;
    }
    throw new Error("owner.identifiers 只允许邮箱或手机");
  }

  return [
    ...(email ? [email] : []),
    ...(phone ? [phone] : []),
  ];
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

export function normalizeWorkspaceCapabilityPatch(
  request: PatchWorkspaceCapabilityRequest,
): PatchWorkspaceCapabilityRequest {
  if (!isPlainObject(request)) {
    throw new Error("Workspace capability patch requires an object request");
  }

  assertAllowedKeys("workspace capability patch", request, [
    "workspacePath",
    "capabilityId",
    "model",
    "clear",
  ]);

  const workspacePath = normalizeOptionalTrimmedString(
    "workspace capability patch.workspacePath",
    request.workspacePath,
  );
  if (!workspacePath) {
    throw new Error("Workspace capability patch requires a non-empty workspacePath");
  }

  const capabilityId = normalizeOptionalEnum("workspace capability patch.capabilityId", request.capabilityId, [
    "brain",
    "vision",
    "tts",
  ]);
  if (!capabilityId) {
    throw new Error("Workspace capability patch requires capabilityId");
  }

  const clear = normalizeOptionalBoolean("workspace capability patch.clear", request.clear) ?? false;
  const model = normalizeOptionalTrimmedString("workspace capability patch.model", request.model);
  if (clear && typeof model !== "undefined") {
    throw new Error("Workspace capability patch cannot provide model together with clear");
  }
  if (!clear && typeof model === "undefined") {
    throw new Error("Workspace capability patch requires model or clear");
  }

  return {
    workspacePath,
    capabilityId,
    ...(clear ? { clear: true } : { model: model ?? "" }),
  };
}

export function normalizeThreadRuntimePatch(
  request: PatchThreadRuntimeRequest,
): PatchThreadRuntimeRequest {
  if (!isPlainObject(request)) {
    throw new Error("Thread runtime patch requires an object request");
  }

  assertAllowedKeys("thread runtime patch", request, [
    "workspacePath",
    "threadId",
    "runtime",
    "clearModel",
  ]);

  const workspacePath = normalizeOptionalTrimmedString(
    "thread runtime patch.workspacePath",
    request.workspacePath,
  );
  if (!workspacePath) {
    throw new Error("Thread runtime patch requires a non-empty workspacePath");
  }

  const threadId = normalizeOptionalTrimmedString(
    "thread runtime patch.threadId",
    request.threadId,
  );
  if (!threadId) {
    throw new Error("Thread runtime patch requires threadId");
  }

  const clearModel = normalizeOptionalBoolean("thread runtime patch.clearModel", request.clearModel) ?? false;
  const patch: PatchThreadRuntimeRequest = {
    workspacePath,
    threadId,
    ...(clearModel ? { clearModel: true } : {}),
  };
  let hasChanges = clearModel;

  if (typeof request.runtime !== "undefined") {
    if (!isPlainObject(request.runtime)) {
      throw new Error("thread runtime patch.runtime must be an object");
    }
    assertAllowedKeys("thread runtime patch.runtime", request.runtime, [
      "kind",
      "provider",
      "model",
    ]);

    const runtime: NonNullable<PatchThreadRuntimeRequest["runtime"]> = {};
    const kind = normalizeOptionalEnum("thread runtime patch.runtime.kind", request.runtime.kind, [
      "agent",
      "tmux",
    ]);
    if (kind) {
      runtime.kind = kind;
      hasChanges = true;
    }

    const provider = normalizeOptionalTrimmedString(
      "thread runtime patch.runtime.provider",
      request.runtime.provider,
    );
    if (typeof provider !== "undefined") {
      runtime.provider = provider;
      hasChanges = true;
    }

    const model = normalizeOptionalTrimmedString(
      "thread runtime patch.runtime.model",
      request.runtime.model,
    );
    if (typeof model !== "undefined") {
      runtime.model = model;
      hasChanges = true;
    }

    if (Object.keys(runtime).length > 0) {
      patch.runtime = runtime;
    }
  }

  if (clearModel && typeof patch.runtime?.model !== "undefined") {
    throw new Error("Thread runtime patch cannot provide runtime.model together with clearModel");
  }
  if (!hasChanges) {
    throw new Error("Thread runtime patch requires at least one supported field");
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

  if (request.command === "settings-channels") {
    return await readSettingsChannelsSurface();
  }

  if (request.command === "settings-identity") {
    return await readSettingsIdentitySurface();
  }

  if (request.command === "workspace-tree") {
    const { readWorkspaceTreeSurface } = await import("../runtime/workspace-tree-surface.js");
    return await readWorkspaceTreeSurface();
  }

  if (request.command === "people") {
    const startTime = Date.now();
    const workspacePath = getWorkspacePath(request.workspace);
    const errors: Diagnostic[] = [];
    if (!existsSync(workspacePath)) {
      errors.push(buildMissingWorkspaceError(workspacePath, request.workspace));
    }

    const { data, warnings } = errors.length === 0
      ? await readWorkspacePeopleSurface(workspacePath)
      : {
          data: {
            workspacePath,
            sourceDir: path.join(workspacePath, ".msgcode", "character-identity"),
            pendingPath: path.join(workspacePath, ".msgcode", "people-pending.json"),
            counts: { people: 0, pending: 0 },
            people: [],
            pending: [],
          },
          warnings: [] as Diagnostic[],
        };

    const status = errors.length > 0 ? "error" : warnings.length > 0 ? "warning" : "pass";
    return createEnvelope(
      `msgcode appliance people --workspace ${request.workspace}`,
      startTime,
      status,
      data,
      warnings,
      errors,
    );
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

function normalizeRuntimeGlobalWorkspacePatch(
  request: PatchRuntimeGlobalWorkspaceRequest,
): { workspaceRoot: string } {
  const unsupported = Object.keys(request).filter((key) => key !== "workspaceRoot");
  if (unsupported.length > 0) {
    throw new Error(`Unsupported runtime global workspace patch field: ${unsupported[0]}`);
  }

  const workspaceRoot = String(request.workspaceRoot ?? "").trim();
  if (!workspaceRoot) {
    throw new Error("runtime global workspace patch.workspaceRoot requires a non-empty path");
  }

  return {
    workspaceRoot: path.resolve(workspaceRoot),
  };
}

export async function runPatchRuntimeGlobalWorkspace(
  request: PatchRuntimeGlobalWorkspaceRequest,
  deps: {
    readRuntimeGlobal?: () => UserRuntimeGlobalConfig;
    writeRuntimeGlobal?: (next: UserRuntimeGlobalConfig) => Promise<void>;
  } = {},
): Promise<{
  path: string;
  exists: true;
  source: "runtime_global.json";
  data: UserRuntimeGlobalConfig;
}> {
  const nextPatch = normalizeRuntimeGlobalWorkspacePatch(request);
  const readRuntimeGlobal = deps.readRuntimeGlobal ?? (() => readRuntimeGlobalConfig());
  const writeRuntimeGlobal = deps.writeRuntimeGlobal ?? writeRuntimeGlobalConfig;

  let runtimeGlobal: UserRuntimeGlobalConfig;
  try {
    runtimeGlobal = readRuntimeGlobal();
  } catch {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
  }

  const nextRuntimeGlobal: UserRuntimeGlobalConfig = {
    ...runtimeGlobal,
    workspace: {
      ...runtimeGlobal.workspace,
      root: nextPatch.workspaceRoot,
      defaultDir: runtimeGlobal.workspace?.defaultDir || DEFAULT_WORKSPACE_DIRNAME,
    },
  };

  await writeRuntimeGlobal(nextRuntimeGlobal);

  return {
    path: getRuntimeGlobalConfigPath(),
    exists: true,
    source: "runtime_global.json",
    data: readRuntimeGlobalConfig(),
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

  let providers: UserProvidersConfig;
  try {
    providers = await readProviders();
  } catch {
    providers = buildDefaultProvidersConfig();
  }

  let agentDefaults: UserAgentDefaultsConfig;
  try {
    agentDefaults = readAgentDefaults();
  } catch {
    agentDefaults = buildDefaultAgentDefaultsConfig();
  }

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

export async function runPatchSettingsChannelsFeishu(
  request: PatchSettingsChannelsFeishuRequest,
  deps: RunPatchSettingsChannelsFeishuDeps = {},
): Promise<SettingsChannelsFeishuPatchResult> {
  const nextPatch = normalizeSettingsChannelsFeishuPatch(request);
  const readRuntimeGlobal = deps.readRuntimeGlobal ?? (() => readRuntimeGlobalConfig());
  const writeRuntimeGlobal = deps.writeRuntimeGlobal ?? writeRuntimeGlobalConfig;

  let runtimeGlobal: UserRuntimeGlobalConfig;
  try {
    runtimeGlobal = readRuntimeGlobal();
  } catch {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
  }

  //// patch feishu transport truth
  const enabledSet = new Set(runtimeGlobal.transports.enabled ?? []);
  const currentFeishu = runtimeGlobal.transports.feishu ?? {};
  const nextEnabled = nextPatch.enabled ?? enabledSet.has("feishu");
  if (nextEnabled) {
    enabledSet.add("feishu");
  } else {
    enabledSet.delete("feishu");
  }

  const nextRuntimeGlobal: UserRuntimeGlobalConfig = {
    ...runtimeGlobal,
    transports: {
      ...runtimeGlobal.transports,
      enabled: [...enabledSet].sort(),
      feishu: {
        ...currentFeishu,
        ...(typeof nextPatch.appId !== "undefined" ? { appId: nextPatch.appId } : {}),
        ...(typeof nextPatch.appSecret !== "undefined" ? { appSecret: nextPatch.appSecret } : {}),
        ...(typeof nextPatch.encryptKey !== "undefined" ? { encryptKey: nextPatch.encryptKey } : {}),
        ...(typeof nextPatch.allowAll !== "undefined" ? { allowAll: nextPatch.allowAll } : {}),
      },
    },
  };

  await writeRuntimeGlobal(nextRuntimeGlobal);

  return {
    runtimeGlobal: {
      path: getRuntimeGlobalConfigPath(),
      exists: true,
      source: "runtime_global.json",
      data: readRuntimeGlobalConfig(),
    },
  };
}

export async function runPatchSettingsIdentity(
  request: PatchSettingsIdentityRequest,
  deps: RunPatchSettingsIdentityDeps = {},
): Promise<SettingsIdentityPatchResult> {
  const nextPatch = normalizeSettingsIdentityPatch(request);
  const readRuntimeGlobal = deps.readRuntimeGlobal ?? (() => readRuntimeGlobalConfig());
  const writeRuntimeGlobal = deps.writeRuntimeGlobal ?? writeRuntimeGlobalConfig;

  let runtimeGlobal: UserRuntimeGlobalConfig;
  try {
    runtimeGlobal = readRuntimeGlobal();
  } catch {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
  }

  const baseline = buildDefaultRuntimeGlobalConfig();
  const security = runtimeGlobal.security ?? baseline.security;
  const owner = security.owner ?? baseline.security.owner;
  const nextOwner = {
    ...owner,
    ...(typeof nextPatch.owner?.identifiers !== "undefined" ? { identifiers: nextPatch.owner.identifiers } : {}),
    primaryIds: {
      ...owner.primaryIds,
      ...(nextPatch.owner?.primaryIds ?? {}),
    },
  };

  const nextRuntimeGlobal: UserRuntimeGlobalConfig = {
    ...runtimeGlobal,
    security: {
      ...security,
      owner: nextOwner,
    },
  };

  await writeRuntimeGlobal(nextRuntimeGlobal);

  return {
    runtimeGlobal: {
      path: getRuntimeGlobalConfigPath(),
      exists: true,
      source: "runtime_global.json",
      data: readRuntimeGlobalConfig(),
    },
  };
}

export async function runPatchSettingsCapabilityPreferences(
  request: PatchSettingsCapabilityPreferencesRequest,
  deps: RunPatchSettingsCapabilityPreferencesDeps = {},
): Promise<SettingsCapabilityPreferencesPatchResult> {
  const nextPatch = normalizeSettingsCapabilityPreferencesPatch(request);
  const readAgentDefaults = deps.readAgentDefaults ?? readAgentDefaultsConfig;
  const writeAgentDefaults = deps.writeAgentDefaults ?? writeAgentDefaultsConfig;

  const agentDefaults = readAgentDefaults();
  const nextAgentDefaults: UserAgentDefaultsConfig = {
    ...agentDefaults,
    capabilities: {
      ...(agentDefaults.capabilities ?? buildDefaultAgentDefaultsConfig().capabilities),
      ...(nextPatch.capabilities?.brain
        ? {
            brain: {
              candidates: (nextPatch.capabilities.brain.candidates ?? []).map((candidate) => ({
                providerId: candidate.providerId,
                modelId: candidate.modelId,
                enabled: candidate.enabled !== false,
              })),
            },
          }
        : {}),
      ...(nextPatch.capabilities?.vision
        ? {
            vision: {
              candidates: (nextPatch.capabilities.vision.candidates ?? []).map((candidate) => ({
                providerId: candidate.providerId,
                modelId: candidate.modelId,
                enabled: candidate.enabled !== false,
              })),
            },
          }
        : {}),
    },
  };

  await writeAgentDefaults(nextAgentDefaults);

  return {
    agentDefaults: {
      path: getAgentDefaultsConfigPath(),
      exists: true,
      source: "agent_defaults.json",
      data: readAgentDefaultsConfig(),
    },
  };
}

export async function runPatchSettingsChannelsFeishuBinding(
  request: PatchSettingsChannelsFeishuBindingRequest,
  deps: RunPatchSettingsChannelsFeishuBindingDeps = {},
): Promise<SettingsChannelsFeishuBindingPatchResult> {
  const nextPatch = normalizeSettingsChannelsFeishuBindingPatch(request);
  const readRouteStore = deps.loadRoutes ?? loadRoutes;
  const saveRouteEntry = deps.saveRouteEntry ?? setRoute;
  const removeRouteEntry = deps.removeRouteEntry ?? deleteRoute;

  if (nextPatch.unbind === true) {
    removeRouteEntry(nextPatch.chatGuid);
    return {
      routes: {
        path: getRoutesFilePathForDisplay(),
        exists: true,
        source: "routes.json",
        data: readRouteStore(),
      },
    };
  }

  const workspacePath = path.resolve(nextPatch.workspacePath!);
  if (!existsSync(workspacePath)) {
    throw new Error(`Feishu binding workspace not found: ${workspacePath}`);
  }

  const workspaceRoot = getWorkspaceRootFromEnvOrDefault();
  const relativeToRoot = path.relative(workspaceRoot, workspacePath);
  if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
    throw new Error(`Feishu binding workspace must stay under workspace root: ${workspaceRoot}`);
  }

  const existingRoute = readRouteStore().routes[nextPatch.chatGuid];
  const now = new Date().toISOString();
  const identity = ensureWorkspaceIdentity(workspacePath, existingRoute?.label ?? path.basename(workspacePath));

  //// upsert route truth on explicit channel binding structure
  saveRouteEntry(nextPatch.chatGuid, {
    channel: "feishu",
    externalChatId: resolveRouteExternalChatId(nextPatch.chatGuid, "feishu"),
    chatGuid: nextPatch.chatGuid,
    chatId: resolveRouteExternalChatId(nextPatch.chatGuid, "feishu"),
    workspacePath,
    workspaceUid: identity.workspaceUid,
    label: existingRoute?.label ?? path.basename(workspacePath),
    botType: existingRoute?.botType ?? "agent-backend",
    modelClient: existingRoute?.modelClient,
    status: nextPatch.status ?? existingRoute?.status ?? "active",
    createdAt: existingRoute?.createdAt ?? now,
    updatedAt: now,
  });

  return {
    routes: {
      path: getRoutesFilePathForDisplay(),
      exists: true,
      source: "routes.json",
      data: readRouteStore(),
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
  const activeKey = resolvePrimaryProviderApiKey(mergedRecord);

  const result = await probeProvider({
    providerId: mergedRecord.id,
    kind: mergedRecord.kind,
    baseUrl: String(mergedRecord.baseUrl ?? "").trim(),
    apiKey: activeKey?.apiKey?.trim() || undefined,
    modelsListPath: resolveProviderModelsListPath({
      providerId: mergedRecord.id,
      kind: mergedRecord.kind,
      protocol: mergedRecord.protocol,
      baseUrl: mergedRecord.baseUrl,
    }),
  });

  if (result.status === "ok" && nextRequest.persistModels === true) {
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
          models: buildDiscoveredProviderModels(result.models, mergedRecord.models),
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

export async function runPatchWorkspaceCapability(
  request: PatchWorkspaceCapabilityRequest,
): Promise<{ data: import("../runtime/workspace-capabilities.js").WorkspaceCapabilitySurfaceData; warnings: Diagnostic[] }> {
  const nextPatch = normalizeWorkspaceCapabilityPatch(request);
  const workspacePath = resolveWorkspaceSettingsPath(nextPatch.workspacePath);
  await saveWorkspaceCapabilityModel(
    workspacePath,
    nextPatch.capabilityId,
    nextPatch.clear ? "" : nextPatch.model ?? "",
  );
  return await readWorkspaceCapabilitySurface(workspacePath);
}

export async function runPatchThreadRuntime(
  request: PatchThreadRuntimeRequest,
): Promise<{
  data: import("../runtime/workspace-thread-surface.js").WorkspaceThreadDetailSurfaceData;
  warnings: Diagnostic[];
}> {
  const nextPatch = normalizeThreadRuntimePatch(request);
  const workspacePath = resolveWorkspaceSettingsPath(nextPatch.workspacePath);
  const { patchThreadRuntime } = await import("../runtime/thread-store.js");

  await patchThreadRuntime({
    workspacePath,
    threadId: nextPatch.threadId,
    runtime: {
      ...(nextPatch.runtime?.kind ? { kind: nextPatch.runtime.kind } : {}),
      ...(typeof nextPatch.runtime?.provider !== "undefined" ? { provider: nextPatch.runtime.provider } : {}),
      ...(nextPatch.clearModel ? { model: "" } : {}),
      ...(typeof nextPatch.runtime?.model !== "undefined" ? { model: nextPatch.runtime.model } : {}),
      ...(nextPatch.runtime?.kind === "tmux" && nextPatch.runtime.provider ? { tmuxClient: nextPatch.runtime.provider } : {}),
    },
  });

  const { data, warnings } = await (await import("../runtime/workspace-thread-surface.js"))
    .readWorkspaceThreadDetailSurface(workspacePath, nextPatch.threadId);
  return { data, warnings };
}

export async function createMainWindow(
  entryModuleUrl = import.meta.url,
  route: "/" | "/onboarding" = "/",
) {
  const { BrowserWindow, screen } = await import("electron");
  const { preloadPath } = resolveElectronRuntimePaths(entryModuleUrl);
  const bounds = resolvePrimaryDisplayCenteredBounds(
    screen.getPrimaryDisplay().workArea,
    {
      width: 1440,
      height: 900,
    },
  );
  const window = new BrowserWindow({
    ...buildMainWindowChromeOptions(),
    title: "Agata",
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    webPreferences: buildElectronWebPreferences(preloadPath),
  });

  // renderer-v2 开发模式：指向 Vite dev server
  if (process.env.MSGCODE_RENDERER_V2_DEV === "1") {
    await loadElectronWindowRoute(window, buildRendererV2RouteUrl(entryModuleUrl, route));
  } else {
    // 默认：renderer-v2 生产构建
    await loadElectronWindowRoute(window, buildRendererV2RouteUrl(entryModuleUrl, route));
  }

  mainWindow = window;
  window.on("closed", () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });
  return window;
}

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let daemonTray: ElectronTray | null = null;
let daemonMenuState: ElectronDaemonMenuState = {
  status: "starting",
  detail: "等待 daemon ready。",
};

function closeMainWorkbenchWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.close();
  }
}

function setElectronDaemonMenuState(nextState: ElectronDaemonMenuState): void {
  daemonMenuState = nextState;
}

async function syncElectronDaemonTray(
  handlers: ElectronDaemonMenuHandlers,
): Promise<void> {
  const { Menu, Tray, nativeImage } = await import("electron");

  if (!daemonTray) {
    const trayIconPath = resolveElectronTrayIconPath();
    if (!trayIconPath) {
      throw new Error("Missing Electron tray icon: Resources/topbar-icon.png/svg");
    }
    const image = trayIconPath.endsWith(".png")
      ? nativeImage.createFromPath(trayIconPath)
      : nativeImage.createFromDataURL(buildElectronDaemonTrayImageDataUrl());
    daemonTray = new Tray(finalizeElectronTrayImage(image));
    daemonTray.setToolTip("Agata");
  }

  daemonTray.setContextMenu(Menu.buildFromTemplate(
    buildElectronDaemonMenuTemplate(daemonMenuState, handlers),
  ));
  daemonTray.setToolTip(`Agata · ${resolveElectronDaemonStatusLabel(daemonMenuState.status)}`);
}

async function readElectronDaemonRunningDetail(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const runtime = await (await import("../runtime/launchd.js")).readLaunchAgentRuntime(env);
  return runtime.pid ? `launchd 已托管运行 (pid=${runtime.pid})` : "launchd 已托管运行";
}

async function restartElectronDaemon(
  env: NodeJS.ProcessEnv = process.env,
  deps: {
    platform?: NodeJS.Platform;
    restartLaunchAgent?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<{ status: string; detail?: string }>;
    readLaunchAgentRuntime?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<{ status: string; detail?: string }>;
    readLastDaemonErrorLine?: (
      env: NodeJS.ProcessEnv,
    ) => Promise<string | null>;
    readDaemonReadyState?: () => Promise<{ pid: number } | null>;
    sleep?: (ms: number) => Promise<void>;
    readyTimeoutMs?: number;
  } = {},
): Promise<void> {
  const platform = deps.platform ?? process.platform;
  if (platform !== "darwin") {
    return;
  }

  const restartAgent = deps.restartLaunchAgent
    ?? (await import("../runtime/launchd.js")).restartLaunchAgent;
  const readRuntime = deps.readLaunchAgentRuntime
    ?? (await import("../runtime/launchd.js")).readLaunchAgentRuntime;
  const readLastError = deps.readLastDaemonErrorLine
    ?? (await import("../runtime/launchd.js")).readLastDaemonErrorLine;
  const readReadyState = deps.readDaemonReadyState
    ?? (await import("../runtime/singleton.js")).readDaemonReadyState;
  const sleep = deps.sleep
    ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  const runtime = await restartAgent(env);
  if (runtime.status !== "running") {
    throw new Error(`msgcode daemon failed to restart: ${runtime.detail ?? runtime.status}`);
  }

  const deadline = Date.now() + (deps.readyTimeoutMs ?? 5_000);
  while (Date.now() < deadline) {
    const ready = await readReadyState();
    if (ready?.pid) {
      return;
    }
    await sleep(150);
  }

  const current = await readRuntime(env);
  const lastError = await readLastError(env);
  throw new Error(
    `msgcode daemon failed to become ready: ${lastError ?? current.detail ?? current.status}`,
  );
}

export async function createSettingsWindow(
  entryModuleUrl = import.meta.url,
  route: ReturnType<typeof normalizeSettingsWindowRoute> = "/settings",
): Promise<BrowserWindow> {
  const { BrowserWindow, screen } = await import("electron");
  const { preloadPath } = resolveElectronRuntimePaths(entryModuleUrl);
  const size = resolveSettingsWindowBounds();
  const bounds = resolvePrimaryDisplayCenteredBounds(
    screen.getPrimaryDisplay().workArea,
    {
      width: size.width,
      height: size.height,
    },
  );
  const window = new BrowserWindow({
    ...buildSettingsWindowChromeOptions(),
    title: "Agata Settings",
    x: bounds.x,
    y: bounds.y,
    width: size.width,
    height: size.height,
    minWidth: size.minWidth,
    minHeight: size.minHeight,
    show: false,
    webPreferences: buildElectronWebPreferences(preloadPath),
  });

  await loadElectronWindowRoute(window, buildRendererV2RouteUrl(entryModuleUrl, route));

  settingsWindow = window;
  window.on("closed", () => {
    if (settingsWindow === window) {
      settingsWindow = null;
    }
  });
  return window;
}

export async function openSettingsRoute(
  entryModuleUrl = import.meta.url,
  options: {
    owner?: BrowserWindow | WebContents | null;
    route?: string;
  } = {},
  deps: {
    getSettingsWindow?: () => BrowserWindow | null;
    createSettingsWindow?: (
      route: ReturnType<typeof normalizeSettingsWindowRoute>,
    ) => Promise<BrowserWindow>;
  } = {},
): Promise<BrowserWindow> {
  const route = normalizeSettingsWindowRoute(options.route);
  const existingSettingsWindow = deps.getSettingsWindow
    ? deps.getSettingsWindow()
    : settingsWindow;

  if (existingSettingsWindow && !existingSettingsWindow.isDestroyed()) {
    await existingSettingsWindow.loadURL(buildRendererV2RouteUrl(entryModuleUrl, route));
    revealElectronWindow(existingSettingsWindow);
    return existingSettingsWindow;
  }

  const nextWindow = deps.createSettingsWindow
    ? await deps.createSettingsWindow(route)
    : await createSettingsWindow(entryModuleUrl, route);
  revealElectronWindow(nextWindow);
  return nextWindow;
}

export async function startElectronRuntime(entryModuleUrl = import.meta.url): Promise<void> {
  const { app, BrowserWindow, dialog, ipcMain } = await import("electron");
  applyElectronDebugSwitches(app);

  const openWorkbenchWindow = async (): Promise<void> => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      revealElectronWindow(mainWindow);
      return;
    }
    const { readFirstRunReadyState } = await import("../runtime/first-run-init.js");
    const gate = readFirstRunReadyState(process.env);
    const plan = resolveElectronStartupGatePlan(gate);
    if (plan.requiresDaemon && daemonMenuState.status !== "running") {
      return;
    }
    await createMainWindow(entryModuleUrl, plan.route);
  };

  await app.whenReady();

  const trayHandlers: ElectronDaemonMenuHandlers = {
    openWorkbench: () => {
      void openWorkbenchWindow();
    },
    openSettings: () => {
      void openSettingsRoute(entryModuleUrl, { route: "/settings" });
    },
    restartDaemon: () => {
      void (async () => {
        closeMainWorkbenchWindow();
        setElectronDaemonMenuState({
          status: "starting",
          detail: "正在重启 Agata…",
        });
        await syncElectronDaemonTray(trayHandlers);

        try {
          await restartElectronDaemon(process.env);
          setElectronDaemonMenuState({
            status: "running",
            detail: await readElectronDaemonRunningDetail(process.env),
          });
          await syncElectronDaemonTray(trayHandlers);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          setElectronDaemonMenuState({
            status: "error",
            detail: message,
          });
          await syncElectronDaemonTray(trayHandlers);
          dialog.showErrorBox("Agata 重启失败", message);
        }
      })();
    },
    stopDaemon: () => {
      void (async () => {
        closeMainWorkbenchWindow();
        try {
          await (await import("../runtime/launchd.js")).stopLaunchAgent(process.env);
          setElectronDaemonMenuState({
            status: "stopped",
            detail: "daemon 已停止。",
          });
          await syncElectronDaemonTray(trayHandlers);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          setElectronDaemonMenuState({
            status: "error",
            detail: message,
          });
          await syncElectronDaemonTray(trayHandlers);
          dialog.showErrorBox("Agata 停止失败", message);
        }
      })();
    },
    quitShell: () => {
      app.quit();
    },
  };

  await syncElectronDaemonTray(trayHandlers);

  let startupGatePlan: ElectronStartupGatePlan;
  try {
    await ensureElectronGlobalConfigReady();
    const { readFirstRunReadyState } = await import("../runtime/first-run-init.js");
    startupGatePlan = resolveElectronStartupGatePlan(readFirstRunReadyState(process.env));
    setElectronDaemonMenuState(startupGatePlan.daemonState);
    await syncElectronDaemonTray(trayHandlers);

    if (startupGatePlan.requiresDaemon) {
      await ensureElectronDaemonReady(process.env);
      setElectronDaemonMenuState({
        status: "running",
        detail: await readElectronDaemonRunningDetail(process.env),
      });
      await syncElectronDaemonTray(trayHandlers);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setElectronDaemonMenuState({
      status: "error",
      detail: message,
    });
    await syncElectronDaemonTray(trayHandlers);
    dialog.showErrorBox("Agata 启动失败", message);
  }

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
    await openSettingsRoute(entryModuleUrl, {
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
  ipcMain.handle(getPatchRuntimeGlobalWorkspaceChannel(), async (_event, request: PatchRuntimeGlobalWorkspaceRequest) => {
    return await runPatchRuntimeGlobalWorkspace(request);
  });
  ipcMain.handle(getPatchSettingsProvidersChannel(), async (_event, request: PatchSettingsProvidersRequest) => {
    return await runPatchSettingsProviders(request);
  });
  ipcMain.handle(getProbeSettingsProviderChannel(), async (_event, request: ProbeSettingsProviderRequest) => {
    return await runProbeSettingsProvider(request);
  });
  ipcMain.handle(getPatchSettingsChannelsFeishuChannel(), async (_event, request: PatchSettingsChannelsFeishuRequest) => {
    return await runPatchSettingsChannelsFeishu(request);
  });
  ipcMain.handle(getPatchSettingsIdentityChannel(), async (_event, request: PatchSettingsIdentityRequest) => {
    return await runPatchSettingsIdentity(request);
  });
  ipcMain.handle(getPatchSettingsCapabilityPreferencesChannel(), async (_event, request: PatchSettingsCapabilityPreferencesRequest) => {
    return await runPatchSettingsCapabilityPreferences(request);
  });
  ipcMain.handle(getPatchSettingsChannelsFeishuBindingChannel(), async (_event, request: PatchSettingsChannelsFeishuBindingRequest) => {
    return await runPatchSettingsChannelsFeishuBinding(request);
  });
  ipcMain.handle(getReadWorkspaceSettingsChannel(), async (_event, request: ReadWorkspaceSettingsRequest) => {
    return await runReadWorkspaceSettings(request);
  });
  ipcMain.handle(getPatchWorkspaceSettingsChannel(), async (_event, request: PatchWorkspaceSettingsRequest) => {
    return await runPatchWorkspaceSettings(request);
  });
  ipcMain.handle(getPatchWorkspaceCapabilityChannel(), async (_event, request: PatchWorkspaceCapabilityRequest) => {
    return await runPatchWorkspaceCapability(request);
  });
  ipcMain.handle(getPatchThreadRuntimeChannel(), async (_event, request: PatchThreadRuntimeRequest) => {
    return await runPatchThreadRuntime(request);
  });
  await openWorkbenchWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length > 0) {
      const window = mainWindow && !mainWindow.isDestroyed()
        ? mainWindow
        : BrowserWindow.getAllWindows()[0];
      if (window) {
        revealElectronWindow(window);
      }
      return;
    }
    void openWorkbenchWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}

export function shouldAutoStartElectronRuntime(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
  versions: NodeJS.ProcessVersions = process.versions,
): boolean {
  if (typeof versions.electron !== "string") {
    return false;
  }
  if (env.MSGCODE_ELECTRON_MAIN_ENTRY?.trim() === "1") {
    return true;
  }
  return argv[1]?.endsWith("main.js") === true;
}

if (shouldAutoStartElectronRuntime()) {
  void startElectronRuntime();
}
