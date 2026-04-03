import { existsSync } from "node:fs";
import path from "node:path";
import {
  buildDefaultRuntimeGlobalConfig,
  getRuntimeGlobalConfigPath,
  readRuntimeGlobalConfig,
  type UserRuntimeGlobalConfig,
} from "../config/user-config.js";
import {
  getRoutesFilePathForDisplay,
  loadRoutes,
  type RouteEntry,
  type RouteStoreData,
} from "../routes/store.js";
import type { Diagnostic } from "../memory/types.js";
import { readWorkspaceTreeSurface } from "./workspace-tree-surface.js";

export interface SettingsChannelsSurfaceFile<T> {
  path: string;
  exists: boolean;
  source: string;
  data: T;
}

export interface SettingsChannelsWorkspaceOption {
  label: string;
  path: string;
}

export interface SettingsChannelsFeishuBindingItem {
  channel: RouteEntry["channel"];
  externalChatId: string;
  chatGuid: string;
  chatId: string;
  workspacePath: string;
  workspaceLabel: string;
  status: RouteEntry["status"];
  botType: RouteEntry["botType"];
  modelClient?: RouteEntry["modelClient"];
  createdAt: string;
  updatedAt: string;
}

export interface SettingsChannelsSurfaceData {
  configDir: string;
  runtimeGlobal: SettingsChannelsSurfaceFile<UserRuntimeGlobalConfig>;
  routes: SettingsChannelsSurfaceFile<RouteStoreData>;
  workspaces: SettingsChannelsWorkspaceOption[];
  feishu: {
    enabled: boolean;
    appId: string;
    appSecret: string;
    encryptKey: string;
    allowAll: boolean;
    status: "ready" | "incomplete" | "disabled";
    bindings: SettingsChannelsFeishuBindingItem[];
  };
}

function isFeishuRoute(entry: RouteEntry): boolean {
  return entry.channel === "feishu";
}

function resolveFeishuStatus(
  enabled: boolean,
  appId: string,
  appSecret: string,
): "ready" | "incomplete" | "disabled" {
  if (!enabled) {
    return "disabled";
  }
  if (appId && appSecret) {
    return "ready";
  }
  return "incomplete";
}

//////// Channels settings read model

export async function readSettingsChannelsSurface(): Promise<{
  data: SettingsChannelsSurfaceData;
  warnings: Diagnostic[];
}> {
  const warnings: Diagnostic[] = [];

  //// read runtime_global.json truth
  const runtimeGlobalPath = getRuntimeGlobalConfigPath();
  const runtimeGlobalExists = existsSync(runtimeGlobalPath);
  let runtimeGlobal: UserRuntimeGlobalConfig;
  try {
    runtimeGlobal = readRuntimeGlobalConfig();
  } catch (error) {
    runtimeGlobal = buildDefaultRuntimeGlobalConfig();
    warnings.push({
      code: "SETTINGS_CHANNELS_RUNTIME_GLOBAL_READ_FAILED",
      message: "runtime_global.json 读取失败，已回落默认渠道配置",
      hint: "检查 runtime_global.json 是否是合法 JSON",
      details: {
        runtimeGlobalPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  //// read routes.json truth
  const routesPath = getRoutesFilePathForDisplay();
  const routesExists = existsSync(routesPath);
  let routes: RouteStoreData;
  try {
    routes = loadRoutes();
  } catch (error) {
    routes = { version: 1, routes: {} };
    warnings.push({
      code: "SETTINGS_CHANNELS_ROUTES_READ_FAILED",
      message: "routes.json 读取失败，已回落空绑定列表",
      hint: "检查 routes.json 是否是合法 JSON",
      details: {
        routesPath,
        error: error instanceof Error ? error.message : String(error),
      },
    });
  }

  //// read workspace options for binding target
  const workspaceTree = await readWorkspaceTreeSurface();
  warnings.push(...workspaceTree.warnings);
  const workspaces = workspaceTree.data.workspaces.map((workspace) => ({
    label: workspace.name,
    path: workspace.path,
  }));

  //// build unified Feishu view while keeping file truth split
  const enabled = runtimeGlobal.transports.enabled.includes("feishu");
  const appId = runtimeGlobal.transports.feishu?.appId?.trim() ?? "";
  const appSecret = runtimeGlobal.transports.feishu?.appSecret?.trim() ?? "";
  const encryptKey = runtimeGlobal.transports.feishu?.encryptKey?.trim() ?? "";
  const allowAll = runtimeGlobal.transports.feishu?.allowAll === true;
  const bindings = Object.values(routes.routes)
    .filter(isFeishuRoute)
    .map((entry) => ({
      channel: entry.channel,
      externalChatId: entry.externalChatId ?? entry.chatId ?? "",
      chatGuid: entry.chatGuid,
      chatId: entry.chatId ?? entry.externalChatId ?? entry.chatGuid,
      workspacePath: entry.workspacePath,
      workspaceLabel: entry.label?.trim() || path.basename(entry.workspacePath),
      status: entry.status,
      botType: entry.botType,
      modelClient: entry.modelClient,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }))
    .sort((left, right) => left.chatGuid.localeCompare(right.chatGuid, "en"));

  return {
    data: {
      configDir: path.dirname(runtimeGlobalPath),
      runtimeGlobal: {
        path: runtimeGlobalPath,
        exists: runtimeGlobalExists,
        source: runtimeGlobalExists ? "runtime_global.json" : "default",
        data: runtimeGlobal,
      },
      routes: {
        path: routesPath,
        exists: routesExists,
        source: routesExists ? "routes.json" : "default",
        data: routes,
      },
      workspaces,
      feishu: {
        enabled,
        appId,
        appSecret,
        encryptKey,
        allowAll,
        status: resolveFeishuStatus(enabled, appId, appSecret),
        bindings,
      },
    },
    warnings,
  };
}
