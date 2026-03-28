/**
 * msgcode: 配置加载模块
 *
 * 从 .env 文件加载配置，提供类型安全的配置访问
 *
 * 配置优先级：
 * 1. ~/.config/msgcode/.env（用户配置，优先）
 * 2. 项目根目录 .env（项目配置，后备）
 * 3. 环境变量（系统环境，兜底）
 */

import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { logger } from "./logger/index.js";
import { readFeishuEnvConfig } from "./config/feishu-env.js";
import { readGroupRoutesFromEnv, type GroupConfig } from "./config/group-routes-env.js";
import { readOwnerEnvConfig } from "./config/owner-env.js";
import { isIdentifierWhitelisted, readWhitelistEnv, type WhitelistConfig } from "./config/whitelist-env.js";
import { DEFAULT_WORKSPACE_DIRNAME, getDefaultWorkspaceRootPath } from "./config/workspace-root.js";
import { parseRuntimeTransports, type RuntimeTransport } from "./config/transports.js";

export type { GroupConfig } from "./config/group-routes-env.js";
export type { WhitelistConfig } from "./config/whitelist-env.js";

/**
 * 获取配置文件路径
 *
 * 优先级：用户配置目录 → 项目根目录
 */
export interface EnvConfigPathInfo {
    path: string;
    exists: boolean;
    source: "user" | "project" | "missing-user";
}

export function getEnvConfigPathInfo(): EnvConfigPathInfo {
    // 用户配置目录：优先尊重 MSGCODE_CONFIG_DIR，避免 settings/providers/env 三份真相分叉
    const configDir = process.env.MSGCODE_CONFIG_DIR ?? path.join(os.homedir(), ".config", "msgcode");
    const userConfig = path.join(configDir, ".env");

    // 项目配置：项目根目录/.env
    const projectConfig = path.join(process.cwd(), ".env");

    if (fs.existsSync(userConfig)) {
        return {
            path: userConfig,
            exists: true,
            source: "user",
        };
    }

    if (fs.existsSync(projectConfig)) {
        return {
            path: projectConfig,
            exists: true,
            source: "project",
        };
    }

    return {
        path: userConfig,
        exists: false,
        source: "missing-user",
    };
}

function getConfigPath(): string {
    const resolved = getEnvConfigPathInfo();
    if (resolved.source === "project") {
        logger.warn("使用项目配置文件，建议迁移到 ~/.config/msgcode/.env");
    }
    return resolved.path;
}

// 加载 .env（使用优先级路径）
const configPath = getConfigPath();
dotenv.config({ path: configPath });

/**
 * 完整配置
 */
export interface Config {
    // Transport 列表（启动时启用哪些通道）
    // - 当前主链已收口为 Feishu-only
    // - 仅保留该字段作为统一状态输出
    transports: RuntimeTransport[];
    // 白名单
    whitelist: WhitelistConfig;
    // 群组路由：群组名 → 配置
    groupRoutes: Map<string, GroupConfig>;
    // 日志级别
    logLevel: "debug" | "info" | "warn" | "error";
    // 工作空间根目录（E08 新增）
    workspaceRoot: string;
    // 未绑定 chat 的默认工作目录名（相对 WORKSPACE_ROOT）
    defaultWorkspaceDir: string;
    // LM Studio 本地 API Base URL（Local Server），默认: http://127.0.0.1:1234
    lmstudioBaseUrl?: string;
    // LM Studio 模型名（可选）
    lmstudioModel?: string;
    // Agent System Prompt（可选）
    agentSystemPrompt?: string;
    // Agent System Prompt 文件路径（可选）
    agentSystemPromptFile?: string;
    // LM Studio 请求超时（毫秒），默认: 120000
    lmstudioTimeoutMs?: number;
    // LM Studio 最大输出 token（可选，默认: 4000）
    lmstudioMaxTokens?: number;
    // LM Studio API Key（可选，服务端需要授权时使用）
    lmstudioApiKey?: string;
    // 结束前最小监督闭环配置
    supervisor: {
        enabled: boolean;
        temperature: number;
        maxTokens: number;
    };
    // 群聊安全：仅允许 owner 触发（可选，默认 false）
    ownerOnlyInGroup: boolean;
    // owner 身份标识（电话/邮箱 handle），用于群聊收口信任边界
    // 逗号分隔：MSGCODE_OWNER=wan2011@me.com,+8613800...
    ownerIdentifiers: string[];
    // 按渠道配置的主要服务对象 ID（软身份事实，不等于硬白名单）
    primaryOwnerIds: {
        imessage: string[];
        feishu: string[];
        telegram: string[];
        discord: string[];
    };

    // Feishu（飞书）Bot 配置（MVP）
    feishu?: {
        appId: string;
        appSecret: string;
        encryptKey?: string;
        // 冒烟期开关：允许飞书消息绕过白名单（默认 false）
        allowAll: boolean;
    };
}

function parseBool(value: string | undefined): boolean {
    if (!value) return false;
    return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseNumber(value: string | undefined, fallback: number): number {
    if (!value) return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return parsed;
}

function parseDefaultWorkspaceDir(): string {
    const raw = (process.env.MSGCODE_DEFAULT_WORKSPACE_DIR || "").trim();
    const dir = raw || DEFAULT_WORKSPACE_DIRNAME;
    // 仅允许相对路径片段（与 /bind 一致：禁止 /、..、~）
    if (dir.startsWith("/") || dir.includes("..") || dir.includes("~")) {
        throw new Error("MSGCODE_DEFAULT_WORKSPACE_DIR 必须是相对路径（不能以 / 开头，不能包含 .. 或 ~）");
    }
    return dir;
}

/**
 * 加载配置
 */
export function loadConfig(): Config {
    const isTest = process.env.NODE_ENV === "test";

    const transports = parseRuntimeTransports();

    const whitelist = readWhitelistEnv({ isTest });
    const ownerConfig = readOwnerEnvConfig({ isTest });
    const supervisorEnabled = process.env.SUPERVISOR_ENABLED
        ? parseBool(process.env.SUPERVISOR_ENABLED)
        : !isTest;
    const supervisorTemperature = parseNumber(process.env.SUPERVISOR_TEMPERATURE, 0.1);
    const supervisorMaxTokens = Math.max(32, Math.floor(parseNumber(process.env.SUPERVISOR_MAX_TOKENS, 300)));

    const groupRoutes = readGroupRoutesFromEnv();

    // 测试环境：不要求真实用户白名单（避免 CI / 本地跑测依赖个人配置）
    if (!isTest) {
        if (whitelist.phones.length === 0 && whitelist.emails.length === 0) {
            throw new Error("白名单为空 (MY_PHONE / MY_EMAIL)，为安全起见请至少配置一项");
        }
        if (ownerConfig.ownerOnlyInGroup && ownerConfig.ownerIdentifiers.length === 0) {
            throw new Error("已启用群聊 owner 收口 (MSGCODE_OWNER_ONLY_IN_GROUP=1)，但未配置 MSGCODE_OWNER");
        }
    }

    const feishu = readFeishuEnvConfig(transports);

    if (!transports.includes("feishu")) {
        throw new Error("未启用任何 transport（MSGCODE_TRANSPORTS 为空）");
    }

    return {
        transports,
        whitelist,
        groupRoutes,
        logLevel: (process.env.LOG_LEVEL as Config["logLevel"]) || "info",
        // E08: 工作空间根目录配置
        workspaceRoot: process.env.WORKSPACE_ROOT || getDefaultWorkspaceRootPath(),
        defaultWorkspaceDir: parseDefaultWorkspaceDir(),
        lmstudioBaseUrl: process.env.LMSTUDIO_BASE_URL,
        lmstudioModel: process.env.LMSTUDIO_MODEL,
        agentSystemPrompt: process.env.AGENT_SYSTEM_PROMPT,
        agentSystemPromptFile: process.env.AGENT_SYSTEM_PROMPT_FILE,
        lmstudioTimeoutMs: process.env.LMSTUDIO_TIMEOUT_MS ? Number(process.env.LMSTUDIO_TIMEOUT_MS) : undefined,
        lmstudioMaxTokens: process.env.LMSTUDIO_MAX_TOKENS ? Number(process.env.LMSTUDIO_MAX_TOKENS) : undefined,
        lmstudioApiKey: process.env.LMSTUDIO_API_KEY,
        supervisor: {
            enabled: supervisorEnabled,
            temperature: supervisorTemperature,
            maxTokens: supervisorMaxTokens,
        },
        ownerOnlyInGroup: ownerConfig.ownerOnlyInGroup,
        ownerIdentifiers: ownerConfig.ownerIdentifiers,
        primaryOwnerIds: ownerConfig.primaryOwnerIds,
        ...(feishu ? { feishu } : {}),
    };
}

/**
 * 全局配置实例
 */
export const config = loadConfig();

/**
 * 检查是否在白名单中
 */
export function isWhitelisted(identifier: string): boolean {
    return isIdentifierWhitelisted(identifier, config.whitelist);
}

export type PrimaryOwnerChannel = keyof Config["primaryOwnerIds"];

export function getPrimaryOwnerIdsForChannel(
    channel: PrimaryOwnerChannel | "unknown"
): string[] {
    if (channel === "unknown") {
        return [];
    }
    return [...(config.primaryOwnerIds[channel] || [])];
}

export function isPrimaryOwnerForChannel(
    channel: PrimaryOwnerChannel | "unknown",
    identifier?: string
): boolean {
    const normalized = (identifier || "").trim();
    if (!normalized) return false;
    return getPrimaryOwnerIdsForChannel(channel).includes(normalized);
}
