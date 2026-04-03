/**
 * msgcode: RouteStore 模块
 *
 * 管理群组到工作空间的持久化映射
 * 文件位置: ~/.config/msgcode/routes.json
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { normalizeChatId } from "../channels/chat-id.js";
import { getWorkspaceRootFromEnvOrDefault } from "../config/workspace-root.js";
import type { BotType, ModelClient } from "../router.js";
import { ensureWorkspaceIdentity, resolveWorkspacePathByUid } from "../runtime/workspace-locator.js";

// ============================================
// 类型定义
// ============================================

/**
 * 单个路由条目
 */
export type RouteChannel = "imessage" | "feishu" | "telegram" | "discord" | "unknown";

export interface RouteEntry {
  /** 完整 chatGuid (如 any;+;xxx 或 i chat;+;xxx) */
  chatGuid: string;
  /** 显式渠道类型 */
  channel?: RouteChannel;
  /** 外部 channel/group 的原生 ID（不带 transport 前缀） */
  externalChatId?: string;
  /** 兼容缓存：与 externalChatId 同义，用于旧读面 */
  chatId?: string;
  /** 工作目录绝对路径 */
  workspacePath: string;
  /** 工作目录稳定身份 */
  workspaceUid?: string;
  /** 可选的友好名称（如 'acme/ops'） */
  label?: string;
  /** Bot 类型 */
  botType: BotType;
  /** E13: 模型客户端（本机可执行） */
  modelClient?: ModelClient;
  /** 绑定状态 */
  status: "active" | "archived" | "paused";
  /** ISO 8601 创建时间 */
  createdAt: string;
  /** ISO 8601 更新时间 */
  updatedAt: string;
}

/**
 * RouteStore 结构
 */
export interface RouteStoreData {
  /** Schema 版本号 */
  version: 1;
  /** 主键为 chatGuid，值为路由配置 */
  routes: Record<string, RouteEntry>;
}

// ============================================
// 常量
// ============================================

/**
 * 临时文件后缀（用于原子写入）
 */
const TEMP_FILE_SUFFIX = ".tmp";

/**
 * 获取 routes.json 文件路径
 * 支持通过环境变量 ROUTES_FILE_PATH 覆盖（用于测试）
 */
function getRoutesFilePath(): string {
  return process.env.ROUTES_FILE_PATH || path.join(os.homedir(), ".config/msgcode/routes.json");
}

export function getRoutesFilePathForDisplay(): string {
  return getRoutesFilePath();
}

function isValidRouteStatus(value: unknown): value is RouteEntry["status"] {
  return value === "active" || value === "archived" || value === "paused";
}

function isValidRouteChannel(value: unknown): value is RouteChannel {
  return value === "imessage" || value === "feishu" || value === "telegram" || value === "discord" || value === "unknown";
}

export function resolveRouteChannel(chatGuid: string): RouteChannel {
  const raw = chatGuid.trim().toLowerCase();
  if (!raw) {
    return "unknown";
  }
  if (raw.startsWith("feishu:")) {
    return "feishu";
  }
  if (raw.startsWith("telegram:")) {
    return "telegram";
  }
  if (raw.startsWith("discord:")) {
    return "discord";
  }
  return "imessage";
}

export function resolveRouteExternalChatId(
  chatGuid: string,
  channel: RouteChannel = resolveRouteChannel(chatGuid),
): string {
  const raw = chatGuid.trim();
  if (!raw) {
    return "";
  }
  if (channel === "feishu") {
    return raw.replace(/^feishu:/i, "");
  }
  if (channel === "telegram") {
    return raw.replace(/^telegram:/i, "");
  }
  if (channel === "discord") {
    return raw.replace(/^discord:/i, "");
  }
  return normalizeChatId(raw);
}

function isRouteEntryShape(value: unknown): value is RouteEntry {
  if (!value || typeof value !== "object") {
    return false;
  }

  const entry = value as Partial<RouteEntry>;
  return (
    typeof entry.chatGuid === "string" &&
    (entry.channel === undefined || isValidRouteChannel(entry.channel)) &&
    (entry.externalChatId === undefined || typeof entry.externalChatId === "string") &&
    (entry.chatId === undefined || typeof entry.chatId === "string") &&
    typeof entry.workspacePath === "string" &&
    (entry.workspaceUid === undefined || typeof entry.workspaceUid === "string") &&
    typeof entry.botType === "string" &&
    isValidRouteStatus(entry.status) &&
    typeof entry.createdAt === "string" &&
    typeof entry.updatedAt === "string"
  );
}

// ============================================
// 辅助函数
// ============================================

/**
 * 获取工作空间根目录
 */
function getWorkspaceRoot(): string {
  return getWorkspaceRootFromEnvOrDefault();
}

/**
 * 解析相对路径为绝对路径（相对于工作空间根目录）
 */
function resolveWorkspacePath(relativePath: string): string {
  const workspaceRoot = getWorkspaceRoot();
  const resolved = path.resolve(workspaceRoot, relativePath);

  // E16: 使用 path.relative 检查越界（更可靠）
  const relative = path.relative(workspaceRoot, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`路径安全错误：路径必须在 ${workspaceRoot} 下`);
  }

  return resolved;
}

function normalizeRouteEntryTruth(chatGuid: string, entry: RouteEntry): RouteEntry {
  const derivedChannel = resolveRouteChannel(chatGuid);
  const channel = (
    derivedChannel === "feishu"
    || derivedChannel === "telegram"
    || derivedChannel === "discord"
  )
    ? derivedChannel
    : (isValidRouteChannel(entry.channel) ? entry.channel : derivedChannel);
  const externalChatId = (
    channel === "feishu"
    || channel === "telegram"
    || channel === "discord"
  )
    ? resolveRouteExternalChatId(chatGuid, channel)
    : (
      entry.externalChatId
      ?? entry.chatId
      ?? resolveRouteExternalChatId(chatGuid, channel)
    ).trim();

  return {
    ...entry,
    chatGuid,
    channel,
    externalChatId,
    // 保留 chatId 作为旧字段别名，但真相由 externalChatId 显式承载
    chatId: externalChatId,
  };
}

// ============================================
// RouteStore API
// ============================================

/**
 * 加载 RouteStore
 *
 * 如果文件不存在，返回空的 RouteStore
 */
export function loadRoutes(): RouteStoreData {
  if (!fs.existsSync(getRoutesFilePath())) {
    return {
      version: 1,
      routes: {},
    };
  }

  try {
    const content = fs.readFileSync(getRoutesFilePath(), "utf8");
    const data = JSON.parse(content) as RouteStoreData;

    // 版本检查
    if (data.version !== 1) {
      throw new Error(`不支持的 RouteStore 版本: ${data.version}`);
    }

    // 修复：历史/手工编辑导致的时间字段损坏（例如 "2026-01-28T18:48:45.3NZ"）
    // 原则：尽量自愈并落盘，避免 /where 出现 "Invalid Date"
    const now = new Date().toISOString();
    let changed = false;
    for (const [chatGuid, entry] of Object.entries(data.routes || {})) {
      if (!isRouteEntryShape(entry)) {
        delete data.routes[chatGuid];
        changed = true;
        continue;
      }

      if (fs.existsSync(entry.workspacePath)) {
        const identity = ensureWorkspaceIdentity(entry.workspacePath, entry.label);
        if (entry.workspaceUid !== identity.workspaceUid) {
          entry.workspaceUid = identity.workspaceUid;
          changed = true;
        }
      } else if (entry.status === "active" && entry.workspaceUid) {
        const relocatedPath = resolveWorkspacePathByUid(entry.workspaceUid);
        if (relocatedPath && relocatedPath !== entry.workspacePath) {
          entry.workspacePath = relocatedPath;
          changed = true;
        }
      }

      const createdOk = Number.isFinite(Date.parse(entry.createdAt));
      const updatedOk = Number.isFinite(Date.parse(entry.updatedAt));

      if (!createdOk) {
        entry.createdAt = now;
        changed = true;
      }

      if (!updatedOk) {
        entry.updatedAt = createdOk ? entry.createdAt : now;
        changed = true;
      }

      const normalizedEntry = normalizeRouteEntryTruth(chatGuid, entry);
      if (
        normalizedEntry.chatGuid !== entry.chatGuid
        || normalizedEntry.channel !== entry.channel
        || normalizedEntry.externalChatId !== entry.externalChatId
        || normalizedEntry.chatId !== entry.chatId
      ) {
        data.routes[chatGuid] = normalizedEntry;
        changed = true;
      }
    }

    if (changed) {
      saveRoutes(data);
    }

    return data;
  } catch (error) {
    throw new Error(`加载 RouteStore 失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * 保存 RouteStore（原子写入）
 *
 * 使用临时文件 + mv 重命名保证原子性
 */
export function saveRoutes(data: RouteStoreData): void {
  const tempPath = getRoutesFilePath() + TEMP_FILE_SUFFIX;

  try {
    const normalizedRoutes = Object.fromEntries(
      Object.entries(data.routes).map(([chatGuid, entry]) => {
        const normalizedEntry = normalizeRouteEntryTruth(chatGuid, entry);
        if (!isRouteEntryShape(normalizedEntry)) {
          throw new Error(`无效的 RouteEntry: ${chatGuid}`);
        }
        return [chatGuid, normalizedEntry];
      }),
    );

    // 确保目录存在
    const dir = path.dirname(getRoutesFilePath());
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // 写入临时文件
    fs.writeFileSync(tempPath, JSON.stringify({
      ...data,
      routes: normalizedRoutes,
    }, null, 2), "utf8");

    // 原子重命名
    fs.renameSync(tempPath, getRoutesFilePath());
  } catch (error) {
    // 清理临时文件
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // 忽略清理错误
      }
    }

    throw new Error(`保存 RouteStore 失败: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * 根据 chatId 查找路由
 *
 * 支持完整 chatGuid、归一化 chatId 或后缀匹配（兼容历史短 ID）
 */
export function getRouteByChatId(chatId: string): RouteEntry | null {
  const data = loadRoutes();
  const normalized = normalizeChatId(chatId);

  // 优先精确匹配 chatGuid
  if (data.routes[chatId]) {
    return data.routes[chatId];
  }

  // 归一化匹配
  for (const entry of Object.values(data.routes)) {
    if ((entry.externalChatId ?? entry.chatId) === normalized || entry.chatGuid === chatId) {
      return entry;
    }
  }

  // 后缀匹配（兼容历史短 ID，如 953e31）
  // 注意：只对无前缀 chatId 启用，避免跨 transport（如 feishu:<id>）误命中。
  if (normalized.includes(":")) {
    return null;
  }

  const suffix = normalized.slice(-8); // 取后 8 位
  for (const entry of Object.values(data.routes)) {
    const entryNormalized = entry.externalChatId ?? entry.chatId ?? "";
    if (entryNormalized.slice(-8) === suffix || entryNormalized.endsWith(normalized)) {
      return entry;
    }
  }

  return null;
}

/**
 * 设置路由
 *
 * 如果 chatGuid 已存在，更新；否则新增
 */
export function setRoute(chatGuid: string, entry: RouteEntry): void {
  const normalizedEntry = normalizeRouteEntryTruth(chatGuid, entry);
  if (!isRouteEntryShape(normalizedEntry)) {
    throw new Error(`无效的 RouteEntry: ${chatGuid}`);
  }

  const data = loadRoutes();

  data.routes[chatGuid] = {
    ...normalizedEntry,
    updatedAt: new Date().toISOString(),
  };

  saveRoutes(data);
}

/**
 * 删除路由
 */
export function deleteRoute(chatGuid: string): void {
  const data = loadRoutes();

  if (data.routes[chatGuid]) {
    delete data.routes[chatGuid];
    saveRoutes(data);
  }
}

/**
 * 创建新的路由绑定
 *
 * @param chatGuid - 完整 chatGuid
 * @param relativePath - 相对路径（相对于工作空间根目录）
 * @param options - 可选参数
 * @returns 创建的路由条目
 */
export function createRoute(
  chatGuid: string,
  relativePath: string,
  options?: {
    label?: string;
    botType?: BotType;
    modelClient?: ModelClient;
  }
): RouteEntry {
  // 解析路径
  const workspacePath = resolveWorkspacePath(relativePath);

  // 创建目录（如果不存在）
  if (!fs.existsSync(workspacePath)) {
    fs.mkdirSync(workspacePath, { recursive: true });
  }

  const now = new Date().toISOString();
  const identity = ensureWorkspaceIdentity(workspacePath, options?.label || relativePath);
  const entry: RouteEntry = {
    chatGuid,
    channel: resolveRouteChannel(chatGuid),
    externalChatId: resolveRouteExternalChatId(chatGuid),
    chatId: resolveRouteExternalChatId(chatGuid),
    workspacePath,
    workspaceUid: identity.workspaceUid,
    label: options?.label || relativePath,
    botType: options?.botType || "default",
    modelClient: options?.modelClient,
    status: "active",
    createdAt: now,
    updatedAt: now,
  };

  setRoute(chatGuid, entry);

  return entry;
}

/**
 * 更新路由状态
 */
export function updateRouteStatus(chatGuid: string, status: RouteEntry["status"]): void {
  const entry = getRouteByChatId(chatGuid);
  if (!entry) {
    throw new Error(`路由不存在: ${chatGuid}`);
  }

  const data = loadRoutes();
  if (data.routes[entry.chatGuid]) {
    data.routes[entry.chatGuid].status = status;
    data.routes[entry.chatGuid].updatedAt = new Date().toISOString();
    saveRoutes(data);
  }
}

/**
 * 获取所有活跃路由
 */
export function getActiveRoutes(): RouteEntry[] {
  const data = loadRoutes();
  return Object.values(data.routes).filter((r) => r.status === "active");
}

/**
 * 导出：获取工作空间根目录（供外部使用）
 */
export function getWorkspaceRootForDisplay(): string {
  return getWorkspaceRoot();
}
