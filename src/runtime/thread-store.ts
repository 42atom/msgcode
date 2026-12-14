/**
 * msgcode: Thread Store - Workspace 对话落盘
 *
 * P5.6.13-R2: 每个 workspace 在 .msgcode/threads/ 自动落盘会话
 * - 一线程一 Markdown 文件
 * - 支持 turn 追加
 * - /clear 后开启新线程文件
 */

import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { logger } from "../logger/index.js";
import { parseSimpleFrontMatter } from "./simple-front-matter.js";
import { ensureWorkspaceIdentity } from "./workspace-locator.js";

// ============================================
// 类型定义
// ============================================

export interface ThreadInfo {
    threadId: string;      // UUID
    chatId: string;
    title: string;
    transport: string;
    workspacePath: string;
    workspaceUid?: string;
    filePath: string;      // 绝对路径
    turnCount: number;
    createdAt: string;     // ISO 字符串
    runtime: ThreadRuntimeState;
}

export interface ThreadRuntimeState {
    kind: "agent" | "tmux";
    provider: string;
    model: string;
    tmuxClient?: string;
    desktopWritable?: boolean;
}

export type RuntimeMeta = ThreadRuntimeState;

interface ThreadState {
    info: ThreadInfo;
    lastTurnTime: string;
}

interface StoredThreadState {
    info: ThreadInfo;
    lastTurnTime: string;
}

// ============================================
// 内存状态（进程级缓存）
// ============================================

// chatId → ThreadState 映射
const threadCache = new Map<string, ThreadState>();

// ============================================
// 工具函数
// ============================================

/**
 * 规范化标题：
 * - 内部换行与连续空白收成单空格
 * - 裁剪前后空白
 * - 长度限制：最多 24 个可见字符
 */
function normalizeTitle(title: string): string {
    let normalized = title.replace(/\s+/g, " ").trim();

    if (normalized.length > 24) {
        normalized = normalized.slice(0, 24).trim();
    }

    return normalized || "untitled";
}

/**
 * 生成文件名标题：在规范化标题基础上移除非法文件名字符
 */
function sanitizeFilenameTitle(title: string): string {
    const sanitized = normalizeTitle(title)
        .replace(/[<>:"/\\|?*]/g, "")
        .trim();

    return sanitized || "untitled";
}

function deriveTransport(chatId: string): string {
    const raw = chatId.toLowerCase();
    if (raw.startsWith("feishu:")) return "feishu";
    if (raw.startsWith("web:")) return "web";
    if (raw.startsWith("neighbor:")) return "neighbor";
    return "unknown";
}

function deriveTitleFromFilename(filePath: string): string {
    const baseName = path.basename(filePath, ".md");
    const title = baseName.replace(/^\d{4}-\d{2}-\d{2}_/, "");
    return title.trim() || baseName;
}

function normalizeStoredRuntimeKind(raw: string | undefined): "agent" | "tmux" | undefined {
    const normalized = (raw || "").trim().toLowerCase();
    if (normalized === "agent" || normalized === "tmux") {
        return normalized;
    }
    return undefined;
}

function normalizeStoredRuntimeProvider(raw: string | undefined): string | undefined {
    const normalized = (raw || "").trim();
    return normalized || undefined;
}

function normalizeStoredRuntimeModel(raw: string | undefined): string {
    const normalized = (raw || "").trim();
    if (!normalized || normalized.toLowerCase() === "auto") {
        return "";
    }
    return normalized;
}

function normalizeStoredDesktopWritable(raw: string | undefined): boolean | undefined {
    const normalized = (raw || "").trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
    return undefined;
}

function buildStoredRuntimeState(
    frontMatter: Record<string, string>,
    transport: string,
): ThreadRuntimeState {
    const kind = normalizeStoredRuntimeKind(frontMatter.runtimeKind) || "agent";
    const tmuxClient = normalizeStoredRuntimeProvider(frontMatter.tmuxClient);
    return {
        kind,
        provider: normalizeStoredRuntimeProvider(frontMatter.agentProvider)
            || (kind === "tmux" ? tmuxClient || "" : ""),
        model: normalizeStoredRuntimeModel(frontMatter.model),
        tmuxClient: kind === "tmux"
            ? (tmuxClient || normalizeStoredRuntimeProvider(frontMatter.agentProvider))
            : undefined,
        desktopWritable: normalizeStoredDesktopWritable(frontMatter.desktopWritable)
            ?? (transport === "web"),
    };
}

function mergeThreadRuntimeState(
    runtime: Partial<ThreadRuntimeState>,
    fallback: ThreadRuntimeState,
): ThreadRuntimeState {
    const kind = runtime.kind ?? fallback.kind;
    const provider = normalizeStoredRuntimeProvider(runtime.provider) || fallback.provider;
    const model = typeof runtime.model === "string"
        ? normalizeStoredRuntimeModel(runtime.model)
        : fallback.model;
    const desktopWritable = typeof runtime.desktopWritable === "boolean"
        ? runtime.desktopWritable
        : fallback.desktopWritable;
    const tmuxClient = kind === "tmux"
        ? normalizeStoredRuntimeProvider(runtime.tmuxClient)
            || (provider === "codex" || provider === "claude-code" ? provider : undefined)
            || fallback.tmuxClient
        : undefined;

    return {
        kind,
        provider,
        model,
        tmuxClient,
        desktopWritable,
    };
}

function buildEffectiveThreadRuntimeState(
    runtime: Partial<ThreadRuntimeState>,
    fallback: ThreadRuntimeState,
): ThreadRuntimeState {
    const merged = mergeThreadRuntimeState(runtime, fallback);
    return {
        ...merged,
        model: normalizeStoredRuntimeModel(merged.model) || fallback.model,
    };
}

function splitThreadDocument(content: string): {
    frontMatterText: string;
    frontMatter: Record<string, string>;
    body: string;
} | null {
    const match = content.match(/^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/);
    if (!match) {
        return null;
    }
    return {
        frontMatterText: match[1] ?? "",
        frontMatter: parseSimpleFrontMatter(match[1] ?? ""),
        body: match[2] ?? "",
    };
}

function parseStoredThread(filePath: string, content: string): StoredThreadState | null {
    const parsedDocument = splitThreadDocument(content);
    if (!parsedDocument) {
        return null;
    }

    const frontMatter = parsedDocument.frontMatter;
    const threadId = frontMatter.threadId?.trim() ?? "";
    const chatId = frontMatter.chatId?.trim() ?? "";
    if (!threadId || !chatId) {
        return null;
    }

    const transport = frontMatter.transport?.trim() || deriveTransport(chatId);
    const body = parsedDocument.body;
    const turnHeaders = Array.from(body.matchAll(/^## Turn \d+ - (.+)$/gm))
        .map((header) => header[1]?.trim() ?? "")
        .filter(Boolean);
    const lastTurnTime = turnHeaders.sort((a, b) => b.localeCompare(a))[0] ?? (frontMatter.createdAt?.trim() || "");

    return {
        info: {
            threadId,
            chatId,
            title: frontMatter.title?.trim() || deriveTitleFromFilename(filePath),
            transport,
            workspacePath: frontMatter.workspacePath?.trim() || path.dirname(path.dirname(path.dirname(filePath))),
            workspaceUid: frontMatter.workspaceUid?.trim() || undefined,
            filePath,
            turnCount: turnHeaders.length,
            createdAt: frontMatter.createdAt?.trim() || "",
            runtime: buildStoredRuntimeState(frontMatter, transport),
        },
        lastTurnTime,
    };
}

async function findExistingThreadByChatId(workspacePath: string, chatId: string): Promise<StoredThreadState | null> {
    const threadsDir = getThreadsDir(workspacePath);
    try {
        const fileNames = (await fs.readdir(threadsDir))
            .filter((name) => name.endsWith(".md"))
            .sort((a, b) => a.localeCompare(b, "zh-CN"));

        const matched: StoredThreadState[] = [];
        for (const fileName of fileNames) {
            const filePath = path.join(threadsDir, fileName);
            const content = await fs.readFile(filePath, "utf-8");
            const parsed = parseStoredThread(filePath, content);
            if (parsed?.info.chatId === chatId) {
                matched.push(parsed);
            }
        }

        if (matched.length === 0) {
            return null;
        }

        return matched.sort((a, b) => b.lastTurnTime.localeCompare(a.lastTurnTime))[0] ?? null;
    } catch {
        return null;
    }
}

function shouldRestoreExistingThread(chatId: string, runtimeMeta: RuntimeMeta): boolean {
    return deriveTransport(chatId) === "web" || runtimeMeta.desktopWritable === true;
}

/**
 * 生成唯一文件名：处理同日重名情况
 * - 基础格式：<YYYY-MM-DD>_<title>.md
 * - 重名后缀：-2/-3/-4...
 */
async function generateUniqueFilename(
    threadsDir: string,
    datePrefix: string,
    title: string
): Promise<string> {
    const baseName = `${datePrefix}_${title}`;
    const ext = ".md";

    // 先尝试基础名称
    const candidate = `${baseName}${ext}`;
    const fullPath = path.join(threadsDir, candidate);

    try {
        await fs.access(fullPath);
        // 文件已存在，需要添加后缀
    } catch {
        // 文件不存在，可以直接使用
        return candidate;
    }

    // 文件已存在，尝试 -2, -3, -4...
    let suffix = 2;
    while (true) {
        const candidateWithSuffix = `${baseName}-${suffix}${ext}`;
        const fullPathWithSuffix = path.join(threadsDir, candidateWithSuffix);

        try {
            await fs.access(fullPathWithSuffix);
            suffix++;
        } catch {
            return candidateWithSuffix;
        }
    }
}

/**
 * 获取 threads 目录路径
 */
function getThreadsDir(workspacePath: string): string {
    return path.join(workspacePath, ".msgcode", "threads");
}

async function listThreadFiles(workspacePath: string): Promise<string[]> {
    return (await fs.readdir(getThreadsDir(workspacePath)))
        .filter((name) => name.endsWith(".md"))
        .sort((a, b) => a.localeCompare(b, "zh-CN"));
}

async function findExistingThreadByThreadId(workspacePath: string, threadId: string): Promise<StoredThreadState | null> {
    try {
        const fileNames = await listThreadFiles(workspacePath);
        for (const fileName of fileNames) {
            const filePath = path.join(getThreadsDir(workspacePath), fileName);
            const content = await fs.readFile(filePath, "utf-8");
            const parsed = parseStoredThread(filePath, content);
            if (parsed?.info.threadId === threadId) {
                return parsed;
            }
        }
        return null;
    } catch {
        return null;
    }
}

function pickCachedThreadByThreadId(threadId: string): ThreadState | undefined {
    for (const state of threadCache.values()) {
        if (state.info.threadId === threadId) {
            return state;
        }
    }
    return undefined;
}

async function resolveWorkspaceFallbackRuntime(workspacePath: string): Promise<ThreadRuntimeState> {
    const {
        DEFAULT_WORKSPACE_CONFIG,
        loadWorkspaceConfig,
    } = await import("../config/workspace.js");
    const {
        buildDefaultAgentDefaultsConfig,
        readAgentDefaultsConfig,
    } = await import("../config/user-config.js");

    const workspaceConfig = await loadWorkspaceConfig(workspacePath);
    let defaults = buildDefaultAgentDefaultsConfig();
    try {
        defaults = readAgentDefaultsConfig();
    } catch {
        defaults = buildDefaultAgentDefaultsConfig();
    }

    const runtimeKind = workspaceConfig["runtime.kind"]
        || (workspaceConfig["runner.default"] === "codex" || workspaceConfig["runner.default"] === "claude-code"
            ? "tmux"
            : undefined)
        || DEFAULT_WORKSPACE_CONFIG["runtime.kind"];

    if (runtimeKind === "tmux") {
        const provider = normalizeStoredRuntimeProvider(workspaceConfig["tmux.client"])
            || (workspaceConfig["runner.default"] === "codex" || workspaceConfig["runner.default"] === "claude-code"
                ? workspaceConfig["runner.default"]
                : undefined)
            || defaults.defaults.tmux.client
            || DEFAULT_WORKSPACE_CONFIG["tmux.client"];
        return {
            kind: "tmux",
            provider,
            model: "",
            tmuxClient: provider,
        };
    }

    const defaultLane = defaults.activeLane === "api" ? "api" : "local";
    const workspaceLane = workspaceConfig["runtime.lane"]
        || (workspaceConfig["runner.default"] === "openai"
            || workspaceConfig["runner.default"] === "minimax"
            || workspaceConfig["runner.default"] === "deepseek"
            ? "api"
            : workspaceConfig["runner.default"] === "agent-backend"
                || workspaceConfig["runner.default"] === "lmstudio"
                || workspaceConfig["runner.default"] === "llama"
                || workspaceConfig["runner.default"] === "claude"
                ? "local"
                : undefined)
        || defaultLane;
    const localProvider = normalizeStoredRuntimeProvider(workspaceConfig["provider.local"])
        || defaults.defaults.local.provider
        || "lmstudio";
    const apiProvider = normalizeStoredRuntimeProvider(workspaceConfig["provider.api"])
        || (workspaceConfig["agent.provider"] === "openai"
            || workspaceConfig["agent.provider"] === "minimax"
            || workspaceConfig["agent.provider"] === "deepseek"
            ? workspaceConfig["agent.provider"]
            : undefined)
        || defaults.defaults.api.provider
        || "minimax";
    const storedTextModel = workspaceLane === "api"
        ? normalizeStoredRuntimeModel(workspaceConfig["model.api.text"])
        : normalizeStoredRuntimeModel(workspaceConfig["model.local.text"]);
    const legacyTextModel = normalizeStoredRuntimeModel(
        workspaceConfig["model.responder"] || workspaceConfig["model.executor"],
    );

    return {
        kind: "agent",
        provider: workspaceLane === "api" ? apiProvider : localProvider,
        model: storedTextModel || legacyTextModel,
        tmuxClient: undefined,
    };
}

/**
 * 构建 front matter
 */
function buildFrontMatter(
    threadInfo: ThreadInfo,
    runtimeMeta: RuntimeMeta
): string {
    const lines = [
        "---",
        `threadId: ${threadInfo.threadId}`,
        `chatId: ${threadInfo.chatId}`,
        `title: ${threadInfo.title}`,
        `transport: ${threadInfo.transport}`,
        `workspace: ${path.basename(threadInfo.workspacePath)}`,
        `workspacePath: ${threadInfo.workspacePath}`,
        `createdAt: ${threadInfo.createdAt}`,
        `runtimeKind: ${runtimeMeta.kind}`,
        `agentProvider: ${runtimeMeta.provider}`,
        `model: ${normalizeStoredRuntimeModel(runtimeMeta.model)}`,
    ];

    if (threadInfo.workspaceUid) {
        lines.splice(7, 0, `workspaceUid: ${threadInfo.workspaceUid}`);
    }

    if (runtimeMeta.tmuxClient) {
        lines.push(`tmuxClient: ${runtimeMeta.tmuxClient}`);
    } else if (runtimeMeta.kind === "agent") {
        lines.push("tmuxClient: none");
    }

    const desktopWritable = runtimeMeta.desktopWritable ?? (threadInfo.transport === "web");
    lines.push(`desktopWritable: ${desktopWritable ? "true" : "false"}`);

    lines.push("---");

    return lines.join("\n");
}

function buildUpdatedThreadInfo(
    base: ThreadInfo,
    runtime: ThreadRuntimeState,
): ThreadInfo {
    return {
        ...base,
        runtime,
    };
}

async function rewriteThreadRuntime(filePath: string, runtime: ThreadRuntimeState): Promise<StoredThreadState> {
    const content = await fs.readFile(filePath, "utf-8");
    const parsed = splitThreadDocument(content);
    const stored = parseStoredThread(filePath, content);
    if (!parsed || !stored) {
        throw new Error(`thread markdown invalid: ${filePath}`);
    }

    const nextInfo = buildUpdatedThreadInfo(stored.info, runtime);
    const frontMatter = buildFrontMatter(nextInfo, runtime);
    await fs.writeFile(filePath, `${frontMatter}\n\n${parsed.body}`, { encoding: "utf-8" });

    return {
        ...stored,
        info: nextInfo,
    };
}

/**
 * 格式化 turn 标题
 */
function formatTurnHeader(turnNumber: number, timestamp: Date): string {
    const isoString = timestamp.toISOString();
    return `## Turn ${turnNumber} - ${isoString}`;
}

// ============================================
// 核心 API
// ============================================

/**
 * 确保线程存在（首次消息或 /clear 后调用）
 *
 * @param chatId - 会话 ID
 * @param workspacePath - Workspace 绝对路径
 * @param firstUserText - 首条用户消息（用于生成标题）
 * @param runtimeMeta - 运行时元信息
 * @returns ThreadInfo
 */
export async function ensureThread(
    chatId: string,
    workspacePath: string,
    firstUserText: string,
    runtimeMeta: RuntimeMeta
): Promise<ThreadInfo> {
    const started = Date.now();

    // 检查缓存
    const cached = threadCache.get(chatId);
    if (cached) {
        logger.debug("Thread already exists in cache", {
            module: "thread-store",
            chatId,
            threadId: cached.info.threadId,
        });
        return cached.info;
    }

    // 创建 threads 目录
    const threadsDir = getThreadsDir(workspacePath);
    await fs.mkdir(threadsDir, { recursive: true });
    const workspaceIdentity = ensureWorkspaceIdentity(workspacePath);

    const restored = shouldRestoreExistingThread(chatId, runtimeMeta)
        ? await findExistingThreadByChatId(workspacePath, chatId)
        : null;
    if (restored) {
        if (!restored.info.workspaceUid) {
            restored.info.workspaceUid = workspaceIdentity.workspaceUid;
        }
        restored.info.runtime = mergeThreadRuntimeState(restored.info.runtime, runtimeMeta);
        threadCache.set(chatId, restored);
        logger.debug("Thread restored from disk", {
            module: "thread-store",
            chatId,
            threadId: restored.info.threadId,
            threadPath: restored.info.filePath,
        });
        return restored.info;
    }

    // 生成标题
    const title = normalizeTitle(firstUserText);
    const fileTitle = sanitizeFilenameTitle(firstUserText);
    const transport = deriveTransport(chatId);
    const datePrefix = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

    // 生成唯一文件名
    const filename = await generateUniqueFilename(threadsDir, datePrefix, fileTitle);
    const filePath = path.join(threadsDir, filename);

    // 构建 ThreadInfo
    const threadInfo: ThreadInfo = {
        threadId: randomUUID(),
        chatId,
        title,
        transport,
        workspacePath,
        workspaceUid: workspaceIdentity.workspaceUid,
        filePath,
        turnCount: 0,
        createdAt: new Date().toISOString(),
        runtime: mergeThreadRuntimeState(runtimeMeta, runtimeMeta),
    };

    // 写入 front matter
    const frontMatter = buildFrontMatter(threadInfo, runtimeMeta);
    const content = `${frontMatter}\n\n`;

    await fs.writeFile(filePath, content, { encoding: "utf-8" });

    // 更新缓存
    threadCache.set(chatId, {
        info: threadInfo,
        lastTurnTime: new Date().toISOString(),
    });

    logger.info("Thread created", {
        module: "thread-store",
        chatId,
        threadId: threadInfo.threadId,
        threadPath: filePath,
        threadTitle: title,
        durationMs: Date.now() - started,
    });

    return threadInfo;
}

export async function createThread(
    workspacePath: string,
    title = "新线程",
): Promise<ThreadInfo> {
    const normalizedWorkspacePath = workspacePath.trim();
    if (!normalizedWorkspacePath) {
        throw new Error("createThread requires workspacePath");
    }

    return await ensureThread(
        `web:${randomUUID()}`,
        normalizedWorkspacePath,
        title,
        {
            ...(await resolveWorkspaceFallbackRuntime(normalizedWorkspacePath)),
            desktopWritable: true,
        },
    );
}

/**
 * 追加一轮对话（用户消息 + 助手回答）
 *
 * @param chatId - 会话 ID
 * @param userText - 用户消息
 * @param assistantText - 助手回答
 * @param timestamp - 时间戳（可选，默认当前时间）
 */
export async function appendTurn(
    chatId: string,
    userText: string,
    assistantText: string,
    timestamp?: Date
): Promise<void> {
    const state = threadCache.get(chatId);
    if (!state) {
        logger.warn("appendTurn called without ensureThread first", {
            module: "thread-store",
            chatId,
        });
        return;
    }

    const started = Date.now();
    const turnTime = timestamp ?? new Date();
    const turnNumber = ++state.info.turnCount;
    state.lastTurnTime = turnTime.toISOString();

    // 格式化 turn 内容
    const turnHeader = formatTurnHeader(turnNumber, turnTime);
    const turnContent = `${turnHeader}\n\n### User\n${userText}\n\n### Assistant\n${assistantText}\n\n`;

    try {
        // 追加到文件末尾
        await fs.appendFile(state.info.filePath, turnContent, { encoding: "utf-8" });

        logger.debug("Turn appended", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistMs: Date.now() - started,
        });
    } catch (error) {
        // 写入失败只记日志，不中断主链路
        logger.error("Failed to append turn", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistError: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - started,
        });
    }
}

/**
 * 追加一条仅 user 的待处理输入
 *
 * 用于桌面可写 thread：先落 user turn，再异步补 assistant。
 */
export async function appendUserTurn(
    chatId: string,
    userText: string,
    timestamp?: Date
): Promise<void> {
    const state = threadCache.get(chatId);
    if (!state) {
        logger.warn("appendUserTurn called without ensureThread first", {
            module: "thread-store",
            chatId,
        });
        return;
    }

    const started = Date.now();
    const turnTime = timestamp ?? new Date();
    const turnNumber = ++state.info.turnCount;
    state.lastTurnTime = turnTime.toISOString();

    const turnHeader = formatTurnHeader(turnNumber, turnTime);
    const turnContent = `${turnHeader}\n\n### User\n${userText}\n\n`;

    try {
        await fs.appendFile(state.info.filePath, turnContent, { encoding: "utf-8" });

        logger.debug("User-only turn appended", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistMs: Date.now() - started,
        });
    } catch (error) {
        logger.error("Failed to append user-only turn", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistError: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - started,
        });
    }
}

/**
 * 追加一条仅 assistant 的后台回帖
 *
 * 用于后台 task 完成后回写线程，不伪造 user turn。
 */
export async function appendAssistantTurn(
    chatId: string,
    assistantText: string,
    timestamp?: Date
): Promise<void> {
    const state = threadCache.get(chatId);
    if (!state) {
        logger.warn("appendAssistantTurn called without ensureThread first", {
            module: "thread-store",
            chatId,
        });
        return;
    }

    const started = Date.now();
    const turnTime = timestamp ?? new Date();
    const turnNumber = ++state.info.turnCount;
    state.lastTurnTime = turnTime.toISOString();

    const turnHeader = formatTurnHeader(turnNumber, turnTime);
    const turnContent = `${turnHeader}\n\n### Assistant\n${assistantText}\n\n`;

    try {
        await fs.appendFile(state.info.filePath, turnContent, { encoding: "utf-8" });

        logger.debug("Assistant-only turn appended", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistMs: Date.now() - started,
        });
    } catch (error) {
        logger.error("Failed to append assistant-only turn", {
            module: "thread-store",
            chatId,
            threadId: state.info.threadId,
            threadTurn: turnNumber,
            threadPersistError: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - started,
        });
    }
}

/**
 * 重置线程（/clear 后调用，创建新线程）
 *
 * @param chatId - 会话 ID
 */
export async function resetThread(chatId: string): Promise<void> {
    // 从缓存中删除，下次消息会创建新线程
    threadCache.delete(chatId);

    logger.info("Thread reset (cache cleared, new thread will be created on next message)", {
        module: "thread-store",
        chatId,
    });
}

/**
 * 获取当前线程信息（用于观测和调试）
 */
export function getThreadInfo(chatId: string): ThreadInfo | undefined {
    return threadCache.get(chatId)?.info;
}

export async function resolveEffectiveThreadRuntime(params: {
    workspacePath: string;
    chatId?: string;
    threadId?: string;
}): Promise<{
    runtime: ThreadRuntimeState;
    source: "thread" | "workspace";
    threadInfo?: ThreadInfo;
}> {
    const workspacePath = params.workspacePath.trim();
    if (!workspacePath) {
        throw new Error("resolveEffectiveThreadRuntime requires workspacePath");
    }

    const fallback = await resolveWorkspaceFallbackRuntime(workspacePath);
    let threadState: ThreadState | StoredThreadState | null = null;

    if (params.threadId?.trim()) {
        threadState = pickCachedThreadByThreadId(params.threadId.trim())
            || await findExistingThreadByThreadId(workspacePath, params.threadId.trim());
    } else if (params.chatId?.trim()) {
        threadState = threadCache.get(params.chatId.trim())
            || await findExistingThreadByChatId(workspacePath, params.chatId.trim());
    }

    if (!threadState) {
        return {
            runtime: fallback,
            source: "workspace",
        };
    }

    return {
        runtime: buildEffectiveThreadRuntimeState(threadState.info.runtime, fallback),
        source: "thread",
        threadInfo: threadState.info,
    };
}

export async function patchThreadRuntime(params: {
    workspacePath: string;
    threadId?: string;
    chatId?: string;
    runtime: Partial<ThreadRuntimeState>;
}): Promise<ThreadInfo> {
    const workspacePath = params.workspacePath.trim();
    if (!workspacePath) {
        throw new Error("patchThreadRuntime requires workspacePath");
    }

    const fallback = await resolveWorkspaceFallbackRuntime(workspacePath);
    const target = params.threadId?.trim()
        ? await findExistingThreadByThreadId(workspacePath, params.threadId.trim())
        : params.chatId?.trim()
            ? await findExistingThreadByChatId(workspacePath, params.chatId.trim())
            : null;

    if (!target) {
        throw new Error("patchThreadRuntime cannot find thread");
    }

    const nextRuntime = mergeThreadRuntimeState({
        ...mergeThreadRuntimeState(target.info.runtime, fallback),
        ...params.runtime,
    }, fallback);
    const rewritten = await rewriteThreadRuntime(target.info.filePath, nextRuntime);

    for (const [chatId, state] of threadCache.entries()) {
        if (state.info.threadId === rewritten.info.threadId || state.info.filePath === rewritten.info.filePath) {
            threadCache.set(chatId, {
                ...state,
                info: rewritten.info,
            });
        }
    }

    return rewritten.info;
}

/**
 * 关闭 thread-store（清理缓存，用于进程关闭时）
 */
export function close(): void {
    threadCache.clear();
    logger.debug("Thread store cache cleared", {
        module: "thread-store",
    });
}
