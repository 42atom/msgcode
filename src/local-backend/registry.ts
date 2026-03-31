/**
 * msgcode: 本地模型后端注册表
 *
 * 目标：
 * - 收口 lmstudio / omlx 的本地运行时配置
 * - 让 chat / vision / embedding / capability probe 共享同一份本地后端真相源
 * - 本轮只支持手动切换，不做自动切换或恢复编排
 */

import {
    resolveConfiguredLocalProviderId,
    resolveLocalProviderRuntime,
} from "../config/user-config.js";

/**
 * 本地后端 ID
 */
export type LocalAgentBackendId = "lmstudio" | "omlx";

/**
 * 本地后端运行时配置
 */
export interface LocalBackendRuntime {
    id: LocalAgentBackendId;
    baseUrl: string;
    apiKey?: string;
    model?: string;
    visionModel?: string;
    embeddingModel?: string;
    timeoutMs: number;
    nativeApiEnabled: boolean;
    supportsModelLifecycle: boolean;
    modelsListPath: string;
    modelsStatusPath?: string;
}

const DEFAULT_LOCAL_BACKEND_TIMEOUT_MS = 120_000;

function parseTimeoutMs(raw: string | undefined, fallback: number): number {
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.floor(parsed);
}

function normalizeBaseUrl(raw: string): string {
    return raw.trim().replace(/\/+$/, "");
}

/**
 * 标准化本地后端 ID
 *
 * 兼容：
 * - 空值 / agent-backend / local-openai -> lmstudio
 * - omlx -> omlx
 */
export function normalizeLocalAgentBackendId(raw?: string): LocalAgentBackendId {
    const normalized = (raw || "").trim().toLowerCase();
    if (normalized === "omlx") {
        return "omlx";
    }
    return "lmstudio";
}

/**
 * 解析当前配置中的本地后端 ID
 *
 * 优先级：
 * 1. 显式传入
 * 2. LOCAL_AGENT_BACKEND
 * 3. 遗留兼容：AGENT_BACKEND=omlx
 * 4. 默认 lmstudio
 */
export function resolveConfiguredLocalBackendId(raw?: string): LocalAgentBackendId {
    const explicit = (raw || "").trim().toLowerCase();
    if (explicit === "lmstudio" || explicit === "omlx") {
        return normalizeLocalAgentBackendId(explicit);
    }
    return normalizeLocalAgentBackendId(resolveConfiguredLocalProviderId());
}

/**
 * 解析本地后端运行时配置
 */
export function resolveLocalBackendRuntime(raw?: string): LocalBackendRuntime {
    const id = resolveConfiguredLocalBackendId(raw);
    const runtime = resolveLocalProviderRuntime(id);

    return {
        id,
        baseUrl: normalizeBaseUrl(runtime.baseUrl),
        apiKey: runtime.apiKey,
        model: runtime.model,
        visionModel: runtime.visionModel,
        embeddingModel: runtime.embeddingModel,
        timeoutMs: parseTimeoutMs(String(runtime.timeoutMs), DEFAULT_LOCAL_BACKEND_TIMEOUT_MS),
        nativeApiEnabled: runtime.nativeApiEnabled,
        supportsModelLifecycle: runtime.supportsModelLifecycle,
        modelsListPath: runtime.modelsListPath,
        modelsStatusPath: runtime.modelsStatusPath,
    };
}

/**
 * 解析视觉模型名
 */
export function resolveLocalVisionModel(runtime: LocalBackendRuntime, fallback: string): string {
    return runtime.visionModel || runtime.model || fallback;
}

/**
 * 解析 embedding 模型名
 */
export function resolveLocalEmbeddingModel(runtime: LocalBackendRuntime, fallback: string): string {
    return runtime.embeddingModel || fallback;
}
