/**
 * msgcode: Agent Backend Tool Loop 模块
 *
 * P5.7-R9-T7: 从 lmstudio.ts 迁移出的工具循环逻辑
 * 主实现已迁出到本文件。
 *
 * 目标：分离工具循环执行与路由编排
 */

import { config } from "../config.js";
import * as path from "node:path";
import * as os from "node:os";
import * as fsPromises from "node:fs/promises";
import * as crypto from "node:crypto";
import { logger } from "../logger/index.js";
import {
    normalizeBaseUrl as normalizeBaseUrlAdapter,
    buildChatCompletionRequest,
    parseChatCompletionResponse,
} from "../providers/openai-compat-adapter.js";
import {
    type AgentToolLoopOptions,
    type AgentToolLoopResult,
    type AgentBackendRuntime,
    type ActionJournalEntry,
    type ParsedToolCall,
    type ToolLoopQuotaSignal,
} from "./types.js";
import {
    resolveBaseSystemPrompt,
    buildExecSystemPrompt,
    buildConversationContextBlocks,
    LMSTUDIO_DEFAULT_CHAT_MODEL,
} from "./prompt.js";
import {
    resolveAgentBackendRuntime,
    normalizeModelOverride,
    resolveRuntimeApiKeySelection,
    withRuntimeProviderFailover,
} from "./config.js";
import { executeWithCapabilityCandidates } from "../runtime/capability-preferences.js";
import { runAgentChat } from "./chat.js";
import { getConflictMode } from "../config/workspace.js";
import {
    filterDefaultLlmTools,
    renderLlmToolIndexForWorkspace,
    resolveLlmToolExposureForWorkspace,
    toAnthropicToolSchemasForWorkspace,
    toOpenAiToolSchemasForWorkspace,
} from "../tools/manifest.js";
import type { ToolName } from "../tools/types.js";
import { buildReadFilePreviewText } from "../tools/previews.js";
import { getChromeRootInfo } from "../browser/chrome-root.js";
import { readWorkspacePackSkillHints } from "../runtime/workspace-pack-skills.js";
import {
    type MiniMaxAnthropicContentBlock,
    type MiniMaxAnthropicMessage,
    type MiniMaxAnthropicToolChoice,
    buildMiniMaxAnthropicHeaders,
    buildMiniMaxAnthropicRequest,
    normalizeMiniMaxAnthropicBaseUrl,
    parseMiniMaxAnthropicResponse,
} from "../providers/minimax-anthropic.js";

// 重导出类型供 index.ts 使用
export type {
    AgentToolLoopOptions,
    AgentToolLoopResult,
    ActionJournalEntry,
    ParsedToolCall,
} from "./types.js";

// ============================================
// 类型定义
// ============================================

type ToolCall = {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
};

type ToolChoice = "auto" | "none" | "required" | {
    type: "function";
    function: { name: string };
};

type ExecutedToolCall = {
    tc: ToolCall;
    args: Record<string, unknown>;
    result: unknown;
};

type ToolRunResult = {
    data?: unknown;
    error?: string;
    errorCode?: string;
    exitCode?: number | null;
    stderrTail?: string;
    stdoutTail?: string;
    fullOutputPath?: string;
    artifacts?: Array<{
        kind: string;
        path: string;
        digest?: string;
    }>;
    previewText?: string;
    durationMs: number;
};

type ResolveModelParams = {
    baseUrl: string;
    configuredModel?: string;
    apiKey?: string;
    timeoutMs?: number;
    nativeApiEnabled?: boolean;
    modelsListPath?: string;
};

type ToolLoopCoreParams = {
    traceId: string;
    route: "tool" | "complex-tool";
    model: string;
    workspacePath: string;
    currentMessageId?: string;
    defaultActionTargetMessageId?: string;
    actionJournal: ActionJournalEntry[];
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    currentToolCalls: ToolCall[];
    executedToolCalls: ExecutedToolCall[];
    stepId: number;
};

type ToolLoopCoreResult = {
    stepId: number;
    roundExecutedToolCalls: ExecutedToolCall[];
    quotaResult?: AgentToolLoopResult;
};

type CompletedToolLoopParams = {
    traceId: string;
    provider: string;
    route: "tool" | "complex-tool";
    model: string;
    actionJournal: ActionJournalEntry[];
    executedToolCalls: ExecutedToolCall[];
    answer: string;
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    stopReason?: string | null;
    finishReason?: string | null;
};

type SerializedExecutedToolResult = {
    toolCallId: string;
    content: string;
};

type OpenAiConversationMessage = {
    role: string;
    content?: string;
    tool_calls?: ToolCall[];
    tool_call_id?: string;
};

type OpenAiToolRoundResponse = {
    assistantRole: string;
    assistantContent?: string;
    toolCalls: ToolCall[];
    finishReason: string | null;
};

/**
 * 统一后端 URL 归一化：
 * - 去掉尾部 `/`
 * - 若包含 `/v1` 后缀则去掉，避免后续拼接 `/v1/chat/completions` 形成 `/v1/v1/...`
 */
function normalizeBaseUrl(raw: string): string {
    let base = normalizeBaseUrlAdapter(raw);
    if (base.endsWith("/v1")) {
        base = base.slice(0, -3);
    }
    return base;
}

function normalizeToolErrorMessage(message: unknown, maxChars = 400): string | undefined {
    const raw = typeof message === "string" ? message : (message instanceof Error ? message.message : String(message));
    const trimmed = (raw || "").trim();
    if (!trimmed) return undefined;
    const singleLine = trimmed.replace(/\s+/g, " ").trim();
    if (singleLine.length <= maxChars) return singleLine;
    if (maxChars <= 16) return singleLine.slice(0, maxChars);
    return `${singleLine.slice(0, maxChars - 14)}...(truncated)`;
}

function maybeExtractSkillReadFilePath(toolName: string, toolResult: ToolRunResult): string | undefined {
    // 仅做最薄审计：只记录成功读取的 skills/**/SKILL.md 路径，不记录任意文件读路径（避免噪声与隐私扩散）。
    if (toolName !== "read_file") return undefined;
    const data = toolResult.data;
    if (!data || typeof data !== "object") return undefined;
    const p = (data as { path?: unknown }).path;
    if (typeof p !== "string" || !p.trim()) return undefined;

    const normalized = path.normalize(p.trim());
    const skillsRoot = `${path.join(os.homedir(), ".config", "msgcode", "skills")}${path.sep}`;
    if (!normalized.startsWith(skillsRoot)) return undefined;
    if (!normalized.endsWith(`${path.sep}SKILL.md`) && !normalized.endsWith("SKILL.md")) return undefined;
    return normalized;
}

type ChatResponse = {
    choices: Array<{
        message?: {
            role?: string;
            content?: string;
            tool_calls?: ToolCall[];
        };
    }>;
    finishReason?: string | null;
};

const AIDOCS_ROOT = process.env.AIDOCS_ROOT || "AIDOCS";
const MAIN_AGENT_MAX_TOKENS = 8192;
const HARD_CAP_TOOL_CALLS = 999;
const HARD_CAP_TOOL_STEPS = 4096;
let cachedLocalModel: { baseUrl: string; id: string } | undefined;

function resolvePositiveIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function resolveMessageToolCallLimit(): number {
    return resolvePositiveIntEnv(process.env.MSGCODE_MESSAGE_TOOL_CALL_LIMIT, 12, 1, HARD_CAP_TOOL_CALLS);
}

function resolveMessageToolStepLimit(): number {
    return resolvePositiveIntEnv(process.env.MSGCODE_MESSAGE_TOOL_STEP_LIMIT, 24, 1, HARD_CAP_TOOL_STEPS);
}

function resolveMessageToolLoopMaxMs(): number {
    return resolvePositiveIntEnv(process.env.MSGCODE_MESSAGE_TOOL_LOOP_MAX_MS, 180_000, 100, 900_000);
}

function buildMessageToolLoopTimeoutAnswer(params: {
    actionJournal: ActionJournalEntry[];
}): string {
    const lastAct = [...params.actionJournal]
        .reverse()
        .find((entry) => entry.phase === "act");
    const lastToolText = lastAct?.tool ? `最后停在 ${lastAct.tool}。` : "";
    return `这轮工具执行耗时过长，我先停在这里，避免继续卡住会话。${lastToolText}请直接再发一次，我会基于已拿到的结果继续。`;
}

function maybeBuildMessageWallClockStopResult(params: {
    runSource?: AgentToolLoopOptions["runSource"];
    startedAtMs: number;
    maxWallClockMs?: number;
    traceId: string;
    provider: string;
    route: "tool" | "complex-tool";
    model: string;
    actionJournal: ActionJournalEntry[];
    executedToolCalls: ExecutedToolCall[];
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
}): AgentToolLoopResult | undefined {
    if (params.runSource !== "message" || !params.maxWallClockMs) return undefined;
    if (Date.now() - params.startedAtMs < params.maxWallClockMs) return undefined;

    const lastExecutedCall = params.executedToolCalls[params.executedToolCalls.length - 1];

    return {
        answer: buildMessageToolLoopTimeoutAnswer({
            actionJournal: params.actionJournal,
        }),
        actionJournal: params.actionJournal,
        continuable: true,
        quotaProfile: params.quotaProfile,
        perTurnToolCallLimit: params.perTurnToolCallLimit,
        perTurnToolStepLimit: params.perTurnToolStepLimit,
        remainingToolCalls: Math.max(0, params.perTurnToolCallLimit - params.executedToolCalls.length),
        remainingSteps: Math.max(0, params.perTurnToolStepLimit - params.executedToolCalls.length),
        continuationReason: "message_tool_loop_wall_clock_exceeded",
        toolCall: lastExecutedCall ? {
            name: lastExecutedCall.tc.function.name,
            args: lastExecutedCall.args,
            result: lastExecutedCall.result,
        } : undefined,
    };
}

function buildQuotaSignal(params: {
    kind: ToolLoopQuotaSignal["kind"];
    scope: ToolLoopQuotaSignal["scope"];
    observed: number;
    limit: number;
}): ToolLoopQuotaSignal {
    return {
        code: "TOOL_LOOP_LIMIT_EXCEEDED",
        kind: params.kind,
        scope: params.scope,
        observed: params.observed,
        limit: params.limit,
        continuation: "heartbeat",
    };
}

function buildContinuableQuotaResult(params: {
    actionJournal: ActionJournalEntry[];
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    remainingToolCalls: number;
    remainingSteps: number;
    continuationReason: string;
    kind: ToolLoopQuotaSignal["kind"];
    scope: ToolLoopQuotaSignal["scope"];
    observed: number;
    limit: number;
    lastExecutedCall?: ExecutedToolCall;
}): AgentToolLoopResult {
    return {
        answer: "TOOL_LOOP_LIMIT_EXCEEDED",
        actionJournal: params.actionJournal,
        continuable: true,
        quotaProfile: params.quotaProfile,
        perTurnToolCallLimit: params.perTurnToolCallLimit,
        perTurnToolStepLimit: params.perTurnToolStepLimit,
        remainingToolCalls: Math.max(0, params.remainingToolCalls),
        remainingSteps: Math.max(0, params.remainingSteps),
        continuationReason: params.continuationReason,
        quotaSignal: buildQuotaSignal({
            kind: params.kind,
            scope: params.scope,
            observed: params.observed,
            limit: params.limit,
        }),
        toolCall: params.lastExecutedCall ? {
            name: params.lastExecutedCall.tc.function.name,
            args: params.lastExecutedCall.args,
            result: params.lastExecutedCall.result,
        } : undefined,
    };
}

function maybeBuildToolCallQuotaResult(params: {
    actionJournal: ActionJournalEntry[];
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    currentToolCallsLength: number;
    executedToolSteps: number;
    lastExecutedCall?: ExecutedToolCall;
}): AgentToolLoopResult | undefined {
    if (params.currentToolCallsLength <= params.perTurnToolCallLimit) return undefined;
    const isHardCapExceeded = params.currentToolCallsLength > HARD_CAP_TOOL_CALLS;

    return buildContinuableQuotaResult({
        actionJournal: params.actionJournal,
        quotaProfile: params.quotaProfile,
        perTurnToolCallLimit: params.perTurnToolCallLimit,
        perTurnToolStepLimit: params.perTurnToolStepLimit,
        remainingToolCalls: 0,
        remainingSteps: params.perTurnToolStepLimit - params.executedToolSteps,
        continuationReason: isHardCapExceeded
            ? `exceeded_hard_cap_tool_calls_${params.currentToolCallsLength}_limit_${HARD_CAP_TOOL_CALLS}`
            : `reached_profile_limit_tool_calls_${params.currentToolCallsLength}_limit_${params.perTurnToolCallLimit}`,
        kind: "tool_calls",
        scope: isHardCapExceeded ? "hard_cap" : "profile",
        observed: params.currentToolCallsLength,
        limit: isHardCapExceeded ? HARD_CAP_TOOL_CALLS : params.perTurnToolCallLimit,
        lastExecutedCall: params.lastExecutedCall,
    });
}

function maybeBuildToolStepQuotaResult(params: {
    actionJournal: ActionJournalEntry[];
    quotaProfile: "conservative" | "balanced" | "aggressive";
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    currentToolCallsLength: number;
    executedToolSteps: number;
    lastExecutedCall?: ExecutedToolCall;
}): AgentToolLoopResult | undefined {
    if (params.executedToolSteps <= params.perTurnToolStepLimit) return undefined;
    const isHardCapExceeded = params.executedToolSteps > HARD_CAP_TOOL_STEPS;

    return buildContinuableQuotaResult({
        actionJournal: params.actionJournal,
        quotaProfile: params.quotaProfile,
        perTurnToolCallLimit: params.perTurnToolCallLimit,
        perTurnToolStepLimit: params.perTurnToolStepLimit,
        remainingToolCalls: params.perTurnToolCallLimit - params.currentToolCallsLength,
        remainingSteps: 0,
        continuationReason: isHardCapExceeded
            ? `exceeded_hard_cap_tool_steps_${params.executedToolSteps}_limit_${HARD_CAP_TOOL_STEPS}`
            : `reached_profile_limit_tool_steps_${params.executedToolSteps}_limit_${params.perTurnToolStepLimit}`,
        kind: "tool_steps",
        scope: isHardCapExceeded ? "hard_cap" : "profile",
        observed: params.executedToolSteps,
        limit: isHardCapExceeded ? HARD_CAP_TOOL_STEPS : params.perTurnToolStepLimit,
        lastExecutedCall: params.lastExecutedCall,
    });
}

async function executeToolCallRound(params: ToolLoopCoreParams): Promise<ToolLoopCoreResult> {
    const roundExecutedToolCalls: ExecutedToolCall[] = [];
    let nextStepId = params.stepId;

    for (const tc of params.currentToolCalls) {
        let args: Record<string, unknown> = {};
        try {
            args = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
            args = {};
        }
        let toolResult: ToolRunResult;
        try {
            toolResult = await runTool(tc.function.name, args, params.workspacePath, {
                currentMessageId: params.currentMessageId,
                defaultActionTargetMessageId: params.defaultActionTargetMessageId,
            });
        } catch (e) {
            toolResult = {
                error: e instanceof Error ? e.message : String(e),
                errorCode: "TOOL_EXEC_FAILED",
                durationMs: 0,
            };
        }

        const executed: ExecutedToolCall = { tc, args, result: buildConversationToolResult(toolResult) };

        if (toolResult.error) {
            const toolErrorCode = toolResult.errorCode || "TOOL_EXEC_FAILED";

            nextStepId++;
            params.actionJournal.push({
                traceId: params.traceId,
                stepId: nextStepId,
                phase: "act",
                timestamp: Date.now(),
                route: params.route,
                model: params.model,
                tool: tc.function.name,
                ok: false,
                exitCode: toolResult.exitCode ?? undefined,
                errorCode: toolErrorCode,
                errorMessage: normalizeToolErrorMessage(toolResult.error),
                stdoutTail: toolResult.stdoutTail ?? undefined,
                stderrTail: toolResult.stderrTail ?? undefined,
                fullOutputPath: toolResult.fullOutputPath ?? undefined,
                durationMs: toolResult.durationMs,
            });
            params.executedToolCalls.push(executed);
            roundExecutedToolCalls.push(executed);

            const quotaResult = maybeBuildToolStepQuotaResult({
                actionJournal: params.actionJournal,
                quotaProfile: params.quotaProfile,
                perTurnToolCallLimit: params.perTurnToolCallLimit,
                perTurnToolStepLimit: params.perTurnToolStepLimit,
                currentToolCallsLength: params.currentToolCalls.length,
                executedToolSteps: params.executedToolCalls.length,
                lastExecutedCall: params.executedToolCalls[params.executedToolCalls.length - 1],
            });
            return {
                stepId: nextStepId,
                roundExecutedToolCalls,
                quotaResult,
            };
        }

        params.executedToolCalls.push(executed);
        roundExecutedToolCalls.push(executed);

        nextStepId++;
        params.actionJournal.push({
            traceId: params.traceId,
            stepId: nextStepId,
            phase: "act",
            timestamp: Date.now(),
            route: params.route,
            model: params.model,
            tool: tc.function.name,
            ok: true,
            readFilePath: maybeExtractSkillReadFilePath(tc.function.name, toolResult),
            durationMs: toolResult.durationMs,
        });

        const quotaResult = maybeBuildToolStepQuotaResult({
            actionJournal: params.actionJournal,
            quotaProfile: params.quotaProfile,
            perTurnToolCallLimit: params.perTurnToolCallLimit,
            perTurnToolStepLimit: params.perTurnToolStepLimit,
            currentToolCallsLength: params.currentToolCalls.length,
            executedToolSteps: params.executedToolCalls.length,
            lastExecutedCall: params.executedToolCalls[params.executedToolCalls.length - 1],
        });
        if (quotaResult) {
            return {
                stepId: nextStepId,
                roundExecutedToolCalls,
                quotaResult,
            };
        }
    }

    return {
        stepId: nextStepId,
        roundExecutedToolCalls,
    };
}

function buildCompletedToolLoopResult(params: CompletedToolLoopParams): AgentToolLoopResult {
    const firstCall = params.executedToolCalls[0]
        ? {
            name: params.executedToolCalls[0].tc.function.name,
            args: params.executedToolCalls[0].args,
            result: params.executedToolCalls[0].result,
        }
        : undefined;
    const metadataRoute = firstCall !== undefined ? "tool" : "no-tool";
    const answer = normalizeCompletedToolLoopAnswer(params.answer, params.executedToolCalls.length);

    logger.info("agent final response metadata", {
        module: "agent-backend/tool-loop",
        traceId: params.traceId,
        route: metadataRoute,
        provider: params.provider,
        ...(params.stopReason !== undefined ? { stopReason: params.stopReason } : {}),
        ...(params.finishReason !== undefined ? { finishReason: params.finishReason } : {}),
        maxTokens: MAIN_AGENT_MAX_TOKENS,
    });

    return {
        answer,
        toolCall: firstCall,
        actionJournal: params.actionJournal,
        decisionSource: params.executedToolCalls.length === 0 ? "model" : undefined,
        quotaProfile: params.quotaProfile,
        perTurnToolCallLimit: params.perTurnToolCallLimit,
        perTurnToolStepLimit: params.perTurnToolStepLimit,
        remainingToolCalls: Math.max(0, params.perTurnToolCallLimit - params.executedToolCalls.length),
        remainingSteps: Math.max(0, params.perTurnToolStepLimit - params.executedToolCalls.length),
    };
}

function normalizeCompletedToolLoopAnswer(answer: string, executedToolCallCount: number): string {
    if (executedToolCallCount === 0) {
        return answer;
    }

    const raw = answer ?? "";
    const lower = raw.toLowerCase();
    const closingTag = "</think>";
    const idx = lower.lastIndexOf(closingTag);
    if (idx < 0) {
        return raw;
    }

    const visible = raw.slice(idx + closingTag.length).trimStart();
    return visible || raw;
}

function serializeExecutedToolResults(roundExecutedToolCalls: ExecutedToolCall[]): SerializedExecutedToolResult[] {
    return roundExecutedToolCalls.map(({ tc, result }) => ({
        toolCallId: tc.id,
        content: serializeToolResultForConversation(tc.function.name, result),
    }));
}

function collectReplayedToolCallIds(serializedToolResults: SerializedExecutedToolResult[]): Set<string> {
    return new Set(serializedToolResults.map(({ toolCallId }) => toolCallId));
}

function buildMiniMaxRoundReplayMessages(
    contentBlocks: MiniMaxAnthropicContentBlock[],
    serializedToolResults: SerializedExecutedToolResult[],
): MiniMaxAnthropicMessage[] {
    const replayedToolCallIds = collectReplayedToolCallIds(serializedToolResults);
    const replayedContentBlocks = contentBlocks.filter((block) => (
        block.type !== "tool_use" || replayedToolCallIds.has(block.id)
    ));

    return [
        {
            role: "assistant",
            content: replayedContentBlocks,
        },
        {
            role: "user",
            content: serializedToolResults.map(({ toolCallId, content }) => ({
                type: "tool_result" as const,
                tool_use_id: toolCallId,
                content,
            })),
        },
    ];
}

function buildOpenAiRoundReplayMessages(params: {
    assistantRole: string;
    assistantContent?: string;
    toolCalls: ToolCall[];
    serializedToolResults: SerializedExecutedToolResult[];
}): OpenAiConversationMessage[] {
    const replayedToolCallIds = collectReplayedToolCallIds(params.serializedToolResults);
    const assistantMessage: OpenAiConversationMessage = {
        role: params.assistantRole,
        tool_calls: params.toolCalls.filter((toolCall) => replayedToolCallIds.has(toolCall.id)),
    };
    if (params.assistantContent !== undefined) {
        assistantMessage.content = params.assistantContent;
    }

    const toolResultMessages: OpenAiConversationMessage[] = params.serializedToolResults.map(({ toolCallId, content }) => ({
        role: "tool",
        tool_call_id: toolCallId,
        content,
    }));

    return [assistantMessage, ...toolResultMessages];
}

async function buildOpenAiExecSystemPrompt(params: {
    baseSystem: string;
    backendRuntime: AgentBackendRuntime;
    workspacePath: string;
    workspaceRootForTools: string;
    toolNames: ToolName[];
    conflictMode: "full" | "assisted";
}): Promise<string> {
    const useMcp = params.backendRuntime.nativeApiEnabled && process.env.LMSTUDIO_ENABLE_MCP === "1" && !!params.workspacePath;
    let system = buildExecSystemPrompt(params.baseSystem, useMcp, params.conflictMode);

    system += `\n\n${await renderLlmToolIndexForWorkspace(params.toolNames, params.workspaceRootForTools)}`;
    const workspacePathHint = buildWorkspacePathHint(params.workspacePath);
    if (workspacePathHint) {
        system += `\n\n${workspacePathHint}`;
    }
    const nativeToolPriorityHint = buildNativeToolPriorityHint(params.toolNames);
    if (nativeToolPriorityHint) {
        system += `\n\n${nativeToolPriorityHint}`;
    }
    const browserRuntimeHint = buildBrowserRuntimeHint(params.toolNames);
    if (browserRuntimeHint) {
        system += `\n\n${browserRuntimeHint}`;
    }

    // 技能系统注入：只有真实暴露了 read_file + bash 时才提示
    if (params.toolNames.includes("read_file") && params.toolNames.includes("bash")) {
        try {
            const { existsSync } = await import("node:fs");
            const { join } = await import("node:path");
            const os = await import("node:os");
            const globalSkillIndexPath = join(os.homedir(), ".config", "msgcode", "skills", "index.json");

            let skillHint = "\n\n[技能系统]\n";
            if (existsSync(globalSkillIndexPath)) {
                try {
                    const indexContent = await fsPromises.readFile(globalSkillIndexPath, "utf-8");
                    skillHint += `全局 skills 索引 JSON（只读）:\n${indexContent.trim()}\n`;
                    const index = JSON.parse(indexContent);
                    if (index.skills && Array.isArray(index.skills) && index.skills.length > 0) {
                        const skillIds: string[] = [];
                        for (const skill of index.skills) {
                            if (!skill || typeof skill !== "object") continue;
                            const id = (skill as { id?: unknown }).id;
                            if (typeof id === "string" && id.trim()) {
                                skillIds.push(id);
                            }
                        }
                        if (skillIds.length > 0) {
                            skillHint += `全局技能：${skillIds.join(", ")}\n`;
                        }
                    }
                } catch {
                    // 忽略
                }
            }
            if (params.workspacePath) {
                try {
                    const { entries } = await readWorkspacePackSkillHints(params.workspacePath);
                    if (entries.length > 0) {
                        skillHint += "\n\n[工作区已安装能力包]\n";
                        skillHint += "以下 skill 只属于当前工作区已安装 pack，不同步到全局 skills 索引；只有当前任务确实涉及对应能力包时，才读相应 SKILL.md。\n";
                        for (const entry of entries) {
                            skillHint += `- ${entry.packName} (${entry.packId})\n`;
                            for (const skillPath of entry.skillPaths) {
                                skillHint += `  - read_file 先读 ${skillPath}\n`;
                            }
                        }
                    }
                } catch {
                    // 忽略
                }
            }
            skillHint += "调用方式：read_file 先读 ~/.config/msgcode/skills/<id>/SKILL.md。把 SKILL.md 当成能力说明书 / 接口文档，仔细阅读后再按里面写明的真实调用合同执行；不要自造 wrapper，不要猜 main.sh，也不要猜 skill 目录里还有别的脚本。skill 是说明书，不是默认执行入口。若当前能力已经作为原生工具暴露（例如 browser、feishu_send_file），优先调用原生工具，不要先绕回 bash/CLI。只有当前能力没有原生工具，或需要额外 CLI / 脚本合同知识时，才读 skill 后继续走 bash/CLI。判断某个 skill 能做什么、不能做什么之前，必须先读清 SKILL.md；如果看完仍然不确定，就先和用户沟通，不要先下结论。";
            system += skillHint;
        } catch {
            // 忽略
        }
    }

    return system.trim();
}

function buildOpenAiConversationMessages(params: {
    system: string;
    workstateContext?: AgentToolLoopOptions["workstateContext"];
    summaryContext?: AgentToolLoopOptions["summaryContext"];
    windowMessages?: AgentToolLoopOptions["windowMessages"];
    prompt: string;
}): OpenAiConversationMessage[] {
    const messages: OpenAiConversationMessage[] = [];
    if (params.system) {
        messages.push({ role: "system", content: params.system });
    }

    const workstateText = (params.workstateContext || "").trim();
    if (workstateText) {
        messages.push({
            role: "assistant",
            content: `[当前工作态骨架]\n${workstateText}`,
        });
    }

    const contextBlocks = buildConversationContextBlocks({
        summaryContext: params.summaryContext,
        windowMessages: params.windowMessages,
    });

    if (contextBlocks.summaryText) {
        messages.push({
            role: "assistant",
            content: `[历史对话摘要]\n${contextBlocks.summaryText}`,
        });
    }

    if (contextBlocks.windowMessages.length > 0) {
        for (const msg of contextBlocks.windowMessages) {
            messages.push({ role: msg.role, content: msg.content });
        }
    }

    messages.push({ role: "user", content: params.prompt });
    return messages;
}

async function requestOpenAiToolRound(params: {
    baseUrl: string;
    chatCompletionsPath?: string;
    model: string;
    messages: OpenAiConversationMessage[];
    tools: readonly unknown[];
    toolChoice?: ToolChoice;
    timeoutMs: number;
    backendRuntime: AgentBackendRuntime;
}): Promise<OpenAiToolRoundResponse> {
    const round = await withRuntimeProviderFailover(params.backendRuntime, async ({ apiKey }) =>
        await callChatCompletionsRaw({
            baseUrl: params.baseUrl,
            chatCompletionsPath: params.chatCompletionsPath,
            model: params.model,
            messages: params.messages,
            tools: params.tools,
            toolChoice: params.toolChoice ?? "auto",
            temperature: 0,
            maxTokens: MAIN_AGENT_MAX_TOKENS,
            timeoutMs: params.timeoutMs,
            apiKey,
        }));

    const nextMessage = round.choices[0]?.message;
    return {
        assistantRole: nextMessage?.role || "assistant",
        assistantContent: nextMessage?.content,
        toolCalls: nextMessage?.tool_calls ?? [],
        finishReason: round.finishReason ?? null,
    };
}

async function requestMiniMaxToolRound(params: {
    baseUrl: string;
    model: string;
    messages: MiniMaxAnthropicMessage[];
    system?: string;
    tools: readonly unknown[];
    timeoutMs: number;
    backendRuntime: AgentBackendRuntime;
}): Promise<{
    role: string;
    contentBlocks: MiniMaxAnthropicContentBlock[];
    content: string;
    toolCalls: ToolCall[];
    stopReason: string | null;
}> {
    return await withRuntimeProviderFailover(params.backendRuntime, async ({ apiKey }) =>
        await callMiniMaxAnthropicRaw({
            baseUrl: params.baseUrl,
            model: params.model,
            messages: params.messages,
            system: params.system,
            tools: params.tools,
            toolChoice: params.tools.length > 0 ? { type: "auto" } : undefined,
            temperature: 0,
            maxTokens: MAIN_AGENT_MAX_TOKENS,
            timeoutMs: params.timeoutMs,
            apiKey,
        }));
}

function getToolNameFromDef(tool: unknown): string | undefined {
    if (!tool || typeof tool !== "object") return undefined;
    const asObj = tool as Record<string, unknown>;
    if (typeof asObj.name === "string" && asObj.name.trim()) return asObj.name;
    const fn = asObj.function as Record<string, unknown> | undefined;
    if (fn && typeof fn.name === "string" && fn.name.trim()) return fn.name;
    return undefined;
}

// ============================================
// HTTP 客户端
// ============================================

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === "AbortError";
}

function buildProviderStatusError(message: string, statusCode?: number): Error {
    const error = new Error(message) as Error & { statusCode?: number };
    if (typeof statusCode === "number") {
        error.statusCode = statusCode;
    }
    return error;
}

async function fetchTextWithTimeout(params: {
    url: string;
    method: "GET" | "POST";
    timeoutMs: number;
    headers?: Record<string, string>;
    body?: string;
    apiKey?: string;
}): Promise<string> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), params.timeoutMs);

    const headers: Record<string, string> = { ...params.headers };
    const apiKey = params.apiKey?.trim();
    if (apiKey) {
        headers["authorization"] = `Bearer ${apiKey}`;
    }

    let resp: Response;
    try {
        resp = await fetch(params.url, {
            method: params.method,
            headers,
            body: params.body,
            signal: controller.signal,
        });
    } catch (error: unknown) {
        clearTimeout(timeoutId);
        if (isAbortError(error)) {
            throw new Error(`API 请求超时`);
        }
        throw new Error(`API 连接失败：${params.url}`);
    }

    clearTimeout(timeoutId);
    const rawText = await resp.text();
    if (!resp.ok) {
        throw buildProviderStatusError(`API 错误 (${resp.status})：${rawText.slice(0, 200)}`, resp.status);
    }
    return rawText;
}

function isModelsList(value: unknown): value is { data: Array<{ id?: unknown; type?: unknown }> } {
    if (!value || typeof value !== "object") return false;
    if (!("data" in value)) return false;
    return Array.isArray((value as { data?: unknown }).data);
}

function extractNativeModels(value: unknown): Array<{ type?: unknown; key?: unknown; loaded_instances?: unknown }> {
    if (!value || typeof value !== "object") return [];

    const obj = value as { data?: unknown; models?: unknown };
    if (Array.isArray(obj.models)) {
        return obj.models as Array<{ type?: unknown; key?: unknown; loaded_instances?: unknown }>;
    }
    if (Array.isArray(obj.data)) {
        return obj.data as Array<{ type?: unknown; key?: unknown; loaded_instances?: unknown }>;
    }
    return [];
}

async function fetchFirstLoadedModelKeyNative(params: {
    baseUrl: string;
    apiKey?: string;
    timeoutMs?: number;
}): Promise<string | null> {
    const url = `${params.baseUrl}/api/v1/models`;
    const rawText = await fetchTextWithTimeout({
        url,
        method: "GET",
        timeoutMs: params.timeoutMs || (typeof config.lmstudioTimeoutMs === "number" && !Number.isNaN(config.lmstudioTimeoutMs)
            ? config.lmstudioTimeoutMs
            : 60_000),
        apiKey: params.apiKey,
    });

    let json: unknown;
    try {
        json = JSON.parse(rawText);
    } catch {
        return null;
    }

    const models = (json as { models?: unknown[] }).models ?? [];
    for (const m of models) {
        if (!m || typeof m !== "object") continue;
        const model = m as { type?: unknown; key?: string; loaded_instances?: unknown[] };
        if (model.type !== "llm") continue;
        if (!Array.isArray(model.loaded_instances) || model.loaded_instances.length === 0) continue;
        const key = model.key;
        if (typeof key !== "string") continue;
        if (key) return key;
    }
    return null;
}

async function isModelPresentInNativeCatalog(params: {
    baseUrl: string;
    key: string;
    apiKey?: string;
    timeoutMs?: number;
}): Promise<boolean> {
    try {
        const url = `${params.baseUrl}/api/v1/models`;
        const rawText = await fetchTextWithTimeout({
            url,
            method: "GET",
            timeoutMs: params.timeoutMs || (typeof config.lmstudioTimeoutMs === "number" && !Number.isNaN(config.lmstudioTimeoutMs)
                ? config.lmstudioTimeoutMs
                : 60_000),
            apiKey: params.apiKey,
        });

        let json: unknown;
        try {
            json = JSON.parse(rawText);
        } catch {
            return false;
        }

        const models = extractNativeModels(json);
        return models.some((m) => m.type === "llm" && typeof m.key === "string" && m.key === params.key);
    } catch {
        return false;
    }
}

async function fetchFirstModelId(params: {
    baseUrl: string;
    apiKey?: string;
    timeoutMs?: number;
    modelsListPath?: string;
    preferNative?: boolean;
}): Promise<string | null> {
    if (params.preferNative !== false) {
        try {
            const id = await fetchFirstLoadedModelKeyNative({
                baseUrl: params.baseUrl,
                apiKey: params.apiKey,
                timeoutMs: params.timeoutMs,
            });
            if (id) return id;
        } catch {
            // ignore and fallback
        }
    }

    const url = `${params.baseUrl}${params.modelsListPath || "/v1/models"}`;
    const timeoutMs = params.timeoutMs || (typeof config.lmstudioTimeoutMs === "number" && !Number.isNaN(config.lmstudioTimeoutMs)
        ? config.lmstudioTimeoutMs
        : 60_000);

    const rawText = await fetchTextWithTimeout({
        url,
        method: "GET",
        timeoutMs,
        apiKey: params.apiKey,
    });

    let json: unknown;
    try {
        json = JSON.parse(rawText);
    } catch {
        return null;
    }

    const nativeModels = extractNativeModels(json);
    for (const item of nativeModels) {
        const id = typeof item.key === "string" ? item.key.trim() : "";
        if (item.type === "llm" && id) return id;
    }

    const data = isModelsList(json) ? json.data : [];
    for (const item of data) {
        const id = typeof item.id === "string" ? item.id.trim() : "";
        if (id) return id;
    }

    throw new Error("本地模型后端未返回可用模型，请先加载至少一个模型。");
}

async function resolveLocalToolLoopModelId(params: ResolveModelParams): Promise<string> {
    const configured = normalizeModelOverride(params.configuredModel);
    if (configured) {
        return configured;
    }

    if (params.nativeApiEnabled ?? true) {
        const preferredAvailable = await isModelPresentInNativeCatalog({
            baseUrl: params.baseUrl,
            key: LMSTUDIO_DEFAULT_CHAT_MODEL,
            apiKey: params.apiKey,
            timeoutMs: params.timeoutMs,
        });
        if (preferredAvailable) {
            if (
                cachedLocalModel &&
                cachedLocalModel.baseUrl === params.baseUrl &&
                cachedLocalModel.id === LMSTUDIO_DEFAULT_CHAT_MODEL
            ) {
                return cachedLocalModel.id;
            }
            cachedLocalModel = { baseUrl: params.baseUrl, id: LMSTUDIO_DEFAULT_CHAT_MODEL };
            return LMSTUDIO_DEFAULT_CHAT_MODEL;
        }
    }

    if (params.nativeApiEnabled ?? true) {
        const loadedModel = await fetchFirstLoadedModelKeyNative({
            baseUrl: params.baseUrl,
            apiKey: params.apiKey,
            timeoutMs: params.timeoutMs,
        });
        if (loadedModel) {
            if (cachedLocalModel && cachedLocalModel.baseUrl === params.baseUrl && cachedLocalModel.id === loadedModel) {
                return cachedLocalModel.id;
            }
            cachedLocalModel = { baseUrl: params.baseUrl, id: loadedModel };
            return loadedModel;
        }
    }

    const firstCatalogModel = await fetchFirstModelId({
        baseUrl: params.baseUrl,
        apiKey: params.apiKey,
        timeoutMs: params.timeoutMs,
        modelsListPath: params.modelsListPath,
        preferNative: params.nativeApiEnabled,
    });
    if (firstCatalogModel) {
        cachedLocalModel = { baseUrl: params.baseUrl, id: firstCatalogModel };
        return firstCatalogModel;
    }

    throw new Error("本地模型后端中没有已加载或可发现的模型。");
}

// ============================================
// 辅助函数
// ============================================

function clipText(text: string, maxChars: number): string {
    if (text.length <= maxChars) return text;
    return `${text.slice(0, maxChars)}...`;
}

const TOOL_RESULT_PREVIEW_MAX_CHARS = 512;

function collectPinnedToolResultLines(asObj: Record<string, unknown>): string[] {
    const lines: string[] = [];

    const errorCode = typeof asObj.errorCode === "string" ? asObj.errorCode.trim() : "";
    const exitCode = typeof asObj.exitCode === "number" || asObj.exitCode === null
        ? String(asObj.exitCode)
        : "";
    const fullOutputPath = typeof asObj.fullOutputPath === "string" ? asObj.fullOutputPath.trim() : "";
    const textPath = typeof asObj.textPath === "string" ? asObj.textPath.trim() : "";
    const textBytes = typeof asObj.textBytes === "number" ? String(asObj.textBytes) : "";
    const statusSummary = typeof asObj.statusSummary === "string" ? asObj.statusSummary.trim() : "";
    const artifactPaths = Array.isArray(asObj.artifacts)
        ? asObj.artifacts
            .map((item) => {
                if (!item || typeof item !== "object") return "";
                const path = (item as { path?: unknown }).path;
                return typeof path === "string" ? path.trim() : "";
            })
            .filter((path) => path.length > 0)
        : [];

    if (errorCode) {
        lines.push(`[errorCode] ${errorCode}`);
    }
    if (exitCode) {
        lines.push(`[exitCode] ${exitCode}`);
    }
    if (fullOutputPath) {
        lines.push(`[fullOutputPath] ${fullOutputPath}`);
    }
    if (textPath) {
        lines.push(`[textPath] ${textPath}`);
    }
    if (textBytes) {
        lines.push(`[textBytes] ${textBytes}`);
    }
    if (statusSummary) {
        lines.push(`[statusSummary] ${statusSummary}`);
    }
    if (artifactPaths.length > 0) {
        lines.push("[artifacts]");
        for (const path of artifactPaths.slice(0, 3)) {
            lines.push(`- ${path}`);
        }
        if (artifactPaths.length > 3) {
            lines.push(`... +${artifactPaths.length - 3} more`);
        }
    }

    return lines;
}

function clipTextPreservingPinnedLines(text: string, pinnedLines: string[], maxChars: number): string {
    const body = text.trim();
    if (!body) {
        return clipText(pinnedLines.join("\n"), maxChars);
    }
    if (body.length <= maxChars || pinnedLines.length === 0) {
        return clipText(body, maxChars);
    }

    const pinnedBlock = pinnedLines.join("\n");
    const reservedChars = pinnedBlock.length + 1;
    if (reservedChars >= maxChars) {
        return clipText(pinnedBlock, maxChars);
    }

    const bodyBudget = maxChars - reservedChars;
    return `${clipText(body, bodyBudget)}\n${pinnedBlock}`;
}

/**
 * 回灌给模型的 tool_result 只保留可用预览，避免单次 read_file/big JSON 直接顶爆上下文。
 */
function serializeToolResultForConversation(toolName: string, result: unknown): string {
    if (toolName === "read_file" && result && typeof result === "object") {
        const record = result as Record<string, unknown>;
        const path = typeof record.path === "string" ? record.path : undefined;
        const kind = record.kind === "binary" ? "binary" : (record.kind === "text" ? "text" : undefined);

        if (path && kind) {
            return buildReadFilePreviewText({
                filePath: path,
                kind,
                content: typeof record.content === "string" ? record.content : undefined,
                byteLength: typeof record.byteLength === "number" ? record.byteLength : (
                    typeof record.totalBytes === "number" ? record.totalBytes : 0
                ),
                totalBytes: typeof record.totalBytes === "number" ? record.totalBytes : 0,
                offset: typeof record.offset === "number" ? record.offset : 0,
                limit: typeof record.limit === "number" ? record.limit : 0,
                hasMore: record.hasMore === true,
                nextOffset: typeof record.nextOffset === "number" ? record.nextOffset : null,
                totalLines: typeof record.totalLines === "number" ? record.totalLines : undefined,
                binaryKind: typeof record.binaryKind === "string" ? record.binaryKind : undefined,
                handle: typeof record.handle === "string" ? record.handle : undefined,
                blob: record.blob && typeof record.blob === "object"
                    ? {
                        type: "file",
                        path: typeof (record.blob as { path?: unknown }).path === "string"
                            ? (record.blob as { path: string }).path
                            : path,
                        byteLength: typeof (record.blob as { byteLength?: unknown }).byteLength === "number"
                            ? (record.blob as { byteLength: number }).byteLength
                            : (typeof record.totalBytes === "number" ? record.totalBytes : 0),
                        mediaKind: typeof (record.blob as { mediaKind?: unknown }).mediaKind === "string"
                            ? (record.blob as { mediaKind: string }).mediaKind
                            : undefined,
                    }
                    : undefined,
                truncated: record.truncated === true,
            }, { maxChars: null });
        }
    }

    if (result && typeof result === "object") {
        const asObj = result as Record<string, unknown>;
        const pinnedLines = collectPinnedToolResultLines(asObj);
        const previewText = (result as { previewText?: unknown }).previewText;
        if (typeof previewText === "string" && previewText.trim()) {
            return clipTextPreservingPinnedLines(previewText, pinnedLines, TOOL_RESULT_PREVIEW_MAX_CHARS);
        }
        const lines = ["[tool_result] preview unavailable", ...pinnedLines];
        const error = asObj.error;
        if (typeof error === "string" && error.trim()) {
            lines.push("[error]");
            lines.push(error.trim());
        } else if (error && typeof error === "object") {
            const message = (error as { message?: unknown }).message;
            if (typeof message === "string" && message.trim()) {
                lines.push("[error]");
                lines.push(message.trim());
            }
        }
        return clipText(lines.join("\n"), TOOL_RESULT_PREVIEW_MAX_CHARS);
    }
    if (typeof result === "string" && result.trim()) {
        return clipText(result.trim(), TOOL_RESULT_PREVIEW_MAX_CHARS);
    }
    return "[tool_result] preview unavailable";
}

function bashCommandLooksMutating(command: string): boolean {
    const input = (command || "").trim();
    if (!input) return false;

    return [
        /\bmsgcode\s+schedule\s+(add|remove|enable|disable)\b/i,
        /(^|[;&|]\s*)(rm|mv|cp|mkdir|touch|chmod|chown)\b/,
        /\bsed\s+-i\b/,
        /\bperl\s+-i\b/,
        /\bapply_patch\b/,
        /\bgit\s+(commit|push|tag|merge|rebase|cherry-pick|am|apply)\b/i,
        /(^|[;&|]\s*)bash\s+.*\/skills\/scheduler\/main\.sh\s+(add|remove|enable|disable)\b/i,
        /(^|[;&|]\s*)bash\s+.*\/skills\/patchright-browser\/main\.sh\b/i,
    ].some((pattern) => pattern.test(input));
}

function hasToolProtocolArtifacts(text: string): boolean {
    const input = (text || "").trim();
    if (!input) return false;
    return (
        /<[\w:-]*tool_call[\w:-]*>/i.test(input) ||
        /<\/[\w:-]*tool_call>/i.test(input) ||
        /<invoke\b/i.test(input) ||
        /<\/invoke>/i.test(input) ||
        /<parameter\b/i.test(input) ||
        /<\/parameter>/i.test(input) ||
        /\[\/?TOOL_CALL\]/i.test(input)
    );
}


function buildConversationToolResult(toolResult: ToolRunResult): unknown {
    if (!toolResult.error) {
        return {
            ...(toolResult.data && typeof toolResult.data === "object"
                ? toolResult.data as Record<string, unknown>
                : { success: true }),
            artifacts: toolResult.artifacts,
            previewText: toolResult.previewText,
        };
    }

    return {
        ok: false,
        error: toolResult.error,
        errorCode: toolResult.errorCode || "TOOL_EXEC_FAILED",
        exitCode: toolResult.exitCode ?? null,
        stderrTail: toolResult.stderrTail ?? "",
        stdoutTail: toolResult.stdoutTail ?? "",
        fullOutputPath: toolResult.fullOutputPath ?? null,
        previewText: toolResult.previewText,
    };
}

/**
 * 获取暴露给 LLM 的工具列表（从单一真相源派生）
 *
 * P5.7-R8c: 收口 LLM 工具暴露层
 *
 * 逻辑：
 * 1. 读取 workspace tooling.allow（允许的工具列表）
 * 2. 调用 resolveLlmToolExposure() 解析暴露结果
 * 3. 返回 exposedTools（ToolName[]）
 *
 * 不再使用历史硬编码白名单
 */
export async function getToolsForLlm(workspacePath?: string): Promise<ToolName[]> {
    // 无 workspace 时，也必须走当前默认配置真相源，避免和真实工具面漂移。
    if (!workspacePath) {
        const { DEFAULT_WORKSPACE_CONFIG } = await import("../config/workspace.js");
        const configuredTools = Array.isArray(DEFAULT_WORKSPACE_CONFIG["tooling.allow"])
            ? (DEFAULT_WORKSPACE_CONFIG["tooling.allow"] as ToolName[])
            : [];
        const allowedTools = filterDefaultLlmTools(configuredTools);
        const exposure = await resolveLlmToolExposureForWorkspace(allowedTools, process.cwd());
        return exposure.exposedTools;
    }
    try {
        const { loadWorkspaceConfig, DEFAULT_WORKSPACE_CONFIG } = await import("../config/workspace.js");
        const cfg = await loadWorkspaceConfig(workspacePath);
        // 单一真相源：workspace 缺少 tooling.allow 时，回退到 DEFAULT_WORKSPACE_CONFIG。
        const configuredTools = Array.isArray(cfg["tooling.allow"])
            ? (cfg["tooling.allow"] as ToolName[])
            : (DEFAULT_WORKSPACE_CONFIG["tooling.allow"] as ToolName[]);
        const allowedTools = filterDefaultLlmTools(configuredTools);

        // 解析 LLM 工具暴露结果，返回 exposedTools
        const exposure = await resolveLlmToolExposureForWorkspace(allowedTools, workspacePath);

        return exposure.exposedTools;
    } catch {
        return [];
    }
}

function buildWorkspacePathHint(workspacePath?: string): string {
    const normalized = (workspacePath || "").trim();
    if (!normalized) return "";

    const workspaceConfigPath = path.join(normalized, ".msgcode", "config.json");
    return [
        "[当前工作区]",
        `当前工作区绝对路径：${normalized}`,
        `当前 workspace config 绝对路径：${workspaceConfigPath}`,
        "当任务要求读取当前 workspace 的 .msgcode/config.json 时，只能使用上面这个绝对路径。",
        "禁止猜测、拼接或虚构其他工作区绝对路径（例如 /Users/admin/*workspace）。",
        "",
        "重要：所有 msgcode CLI 命令（如 schedule add/remove/list）必须显式带上 --workspace 参数：",
        `  --workspace ${normalized}`,
    ].join("\n");
}

function buildBrowserRuntimeHint(toolNames: ToolName[]): string {
    if (!toolNames.includes("browser")) {
        return "";
    }

    try {
        const chrome = getChromeRootInfo();
        return [
            "[当前浏览器底座]",
            "唯一正式浏览器通道：browser 工具（Patchright + Chrome-as-State）。",
            "唯一正式连接方式：Patchright connectOverCDP。",
            `共享工作 Chrome profilesRoot：${chrome.profilesRoot}`,
            `默认工作 Chrome root：${chrome.chromeRoot}`,
            "如需人工启动共享工作 Chrome，只能使用下面这条系统提供的启动命令：",
            chrome.launchCommand,
            "不要猜测其他浏览器路径，不要使用 agent-browser 作为正式浏览器通道。",
            "instances.stop 和 tabs.list 必须传真实 instanceId，不允许裸调。",
            "instanceId 只能来自 instances.launch、instances.list、tabs.open 等真实返回值，不允许自己猜。",
            "tabId 只能来自 tabs.open、tabs.list、snapshot、text 的真实返回值，不允许自己写 1、2、3。",
            "如需查看 Patchright browser CLI 合同，可读取 ~/.config/msgcode/skills/patchright-browser/SKILL.md。",
        ].join("\n");
    } catch (error) {
        return [
            "[当前浏览器底座]",
            "唯一正式浏览器通道：browser 工具（Patchright + Chrome-as-State）。",
            `浏览器底座信息解析失败：${error instanceof Error ? error.message : String(error)}`,
            "不要猜测其他浏览器路径，不要使用 agent-browser 作为正式浏览器通道。",
            "instances.stop 和 tabs.list 必须传真实 instanceId，不允许裸调。",
            "instanceId 只能来自真实 browser 返回值，不允许自己猜。",
        ].join("\n");
    }
}

function buildNativeToolPriorityHint(toolNames: ToolName[]): string {
    const lines: string[] = [];

    lines.push("[原生工具优先]");
    lines.push("如果当前能力已经作为原生工具暴露，就优先调用原生工具，不要先走 bash 包一层 CLI。");
    lines.push("bash 只用于系统命令、脚本 glue、排障、或当前确实没有原生工具的能力；不要把已有原生工具再包装一层。");
    if (toolNames.includes("help_docs")) {
        lines.push("如果你不确定 msgcode CLI 的命令名、参数或输出合同，先调用 help_docs，不要先猜 bash 命令。");
        lines.push("只有当 help_docs 仍不足以覆盖具体能力边界或步骤时，才再去读对应 skill 的 SKILL.md。");
    }

    if (toolNames.includes("feishu_send_file")) {
        lines.push("发送文件回飞书群时，唯一正式发送入口是 feishu_send_file。");
        lines.push("不要先用 bash 调 msgcode CLI 假装发送文件；只有 feishu_send_file 成功后，才可回答“已发送”。");
        lines.push("如果用户明确要求“把当前工作目录里的某个文件发回当前群/当前会话”，这就是必须执行的动作题；没有真实 feishu_send_file 回执前，不要直接结束。");
    }

    if (toolNames.includes("write_file") || toolNames.includes("edit_file")) {
        lines.push("文件写入或补丁修改默认优先原生 write_file / edit_file。");
        lines.push("只有在需要复杂 shell 管道、批处理或系统级命令时，才退回 bash。");
    }

    if (toolNames.includes("browser")) {
        lines.push("浏览器真实任务（打开网页、读标题、点击、截图）默认优先 browser 工具。");
        lines.push("只有在排障、查 root/instances/tabs 状态、或确认 CLI 合同时，才转向 msgcode browser CLI。");
    }

    return lines.join("\n");
}

async function runTool(
    name: string,
    args: Record<string, unknown>,
    root: string,
    context?: {
        currentMessageId?: string;
        defaultActionTargetMessageId?: string;
    }
): Promise<ToolRunResult> {
    const { executeTool } = await import("../tools/bus.js");
    const { randomUUID } = await import("node:crypto");

    const result = await executeTool(name as any, args, {
        workspacePath: root,
        currentMessageId: context?.currentMessageId,
        defaultActionTargetMessageId: context?.defaultActionTargetMessageId,
        source: "llm-tool-call",
        requestId: `agent-${randomUUID()}`,
    });

    if (!result.ok) {
        return {
            error: result.error?.message || "tool execution failed",
            errorCode: result.error?.code || "TOOL_EXEC_FAILED",
            exitCode: result.exitCode ?? null,
            stderrTail: result.stderrTail ?? "",
            stdoutTail: result.stdoutTail ?? "",
            fullOutputPath: result.fullOutputPath,
            previewText: result.previewText,
            durationMs: result.durationMs,
        };
    }

    return {
        data: result.data || { success: true },
        artifacts: result.artifacts,
        previewText: result.previewText,
        durationMs: result.durationMs,
    };
}

async function callChatCompletionsRaw(params: {
    baseUrl: string;
    chatCompletionsPath?: string;
    model: string;
    messages: Array<{ role: string; content?: string; tool_call_id?: string; tool_calls?: ToolCall[] }>;
    tools: readonly unknown[];
    toolChoice: ToolChoice;
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
    apiKey?: string;
}): Promise<ChatResponse> {
    const url = `${params.baseUrl}${params.chatCompletionsPath || "/v1/chat/completions"}`;
    const stop = params.toolChoice === "none" ? undefined : ["[END_TOOL_REQUEST]"];

    const body = buildChatCompletionRequest({
        model: params.model,
        messages: params.messages,
        tools: params.tools,
        toolChoice: params.toolChoice,
        maxTokens: params.maxTokens,
        temperature: params.temperature,
        stop,
    });

    const rawText = await fetchTextWithTimeout({
        url,
        method: "POST",
        timeoutMs: params.timeoutMs,
        headers: { "content-type": "application/json" },
        body,
        apiKey: params.apiKey,
    });

    const parsed = parseChatCompletionResponse(rawText);

    if (parsed.error) {
        throw new Error(`Agent backend API 错误：${parsed.error}`);
    }

    const json: ChatResponse = {
        choices: [{
            message: {
                role: "assistant",
                content: parsed.content ?? undefined,
                tool_calls: parsed.toolCalls.length > 0
                    ? parsed.toolCalls.map((tc, idx) => ({
                        id: tc.id || `tool_call_${idx}`,
                        type: "function",
                        function: {
                            name: tc.name,
                            arguments: tc.arguments,
                        },
                    }))
                    : undefined,
            },
        }],
        finishReason: parsed.finishReason,
    };

    return json;
}

function splitSystemFromMessages(
    messages: Array<{ role: string; content?: string }>
): { system?: string; messages: MiniMaxAnthropicMessage[] } {
    const systemParts: string[] = [];
    const converted: MiniMaxAnthropicMessage[] = [];

    for (const msg of messages) {
        const content = typeof msg.content === "string" ? msg.content : "";
        if (!content.trim()) continue;

        if (msg.role === "system") {
            systemParts.push(content);
            continue;
        }

        const role = msg.role === "assistant" ? "assistant" : "user";
        converted.push({ role, content });
    }

    const system = systemParts.join("\n\n").trim();
    return {
        system: system || undefined,
        messages: converted,
    };
}

function toInternalToolCalls(toolCalls: Array<{ id: string; name: string; arguments: string }>): ToolCall[] {
    return toolCalls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: {
            name: tc.name,
            arguments: tc.arguments,
        },
    }));
}

async function callMiniMaxAnthropicRaw(params: {
    baseUrl: string;
    model: string;
    messages: MiniMaxAnthropicMessage[];
    system?: string;
    tools: readonly unknown[];
    toolChoice?: MiniMaxAnthropicToolChoice;
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
    apiKey?: string;
}): Promise<{
    role: string;
    contentBlocks: MiniMaxAnthropicContentBlock[];
    content: string;
    toolCalls: ToolCall[];
    stopReason: string | null;
}> {
    const url = `${normalizeMiniMaxAnthropicBaseUrl(params.baseUrl)}/v1/messages`;
    const rawText = await fetchTextWithTimeout({
        url,
        method: "POST",
        timeoutMs: params.timeoutMs,
        headers: buildMiniMaxAnthropicHeaders(params.apiKey),
        body: buildMiniMaxAnthropicRequest({
            model: params.model,
            messages: params.messages,
            system: params.system,
            tools: params.tools,
            toolChoice: params.toolChoice,
            maxTokens: params.maxTokens,
            temperature: params.temperature,
        }),
    });

    const parsed = parseMiniMaxAnthropicResponse(rawText);
    if (parsed.error) {
        throw new Error(`MiniMax API 错误：${parsed.error}`);
    }

    return {
        role: parsed.role,
        contentBlocks: parsed.contentBlocks,
        content: parsed.textContent,
        toolCalls: toInternalToolCalls(parsed.toolCalls),
        stopReason: parsed.stopReason,
    };
}

async function runMiniMaxAnthropicToolLoop(params: {
    options: AgentToolLoopOptions;
    backendRuntime: AgentBackendRuntime;
    baseUrl: string;
    model: string;
    timeoutMs: number;
    root: string;
    route: "tool" | "complex-tool";
    traceId: string;
    perTurnToolCallLimit: number;
    perTurnToolStepLimit: number;
    quotaProfile: "conservative" | "balanced" | "aggressive";
    baseMessages: Array<{ role: string; content?: string }>;
    activeToolSchemas: readonly unknown[];
    workspacePath: string;
    currentMessageId?: string;
    defaultActionTargetMessageId?: string;
}): Promise<AgentToolLoopResult> {
    const actionJournal: ActionJournalEntry[] = [];
    let stepId = 0;
    const startedAtMs = Date.now();
    const maxWallClockMs = params.options.runSource === "message"
        ? resolveMessageToolLoopMaxMs()
        : undefined;

    const anthropicContext = splitSystemFromMessages(params.baseMessages);
    let conversationMessages = anthropicContext.messages;
    let response = await requestMiniMaxToolRound({
        backendRuntime: params.backendRuntime,
        baseUrl: params.baseUrl,
        model: params.model,
        messages: conversationMessages,
        system: anthropicContext.system,
        tools: params.activeToolSchemas,
        timeoutMs: params.timeoutMs,
    });

    let toolCalls = response.toolCalls;

    const executedToolCalls: ExecutedToolCall[] = [];
    let currentResponse = response;
    let currentToolCalls = toolCalls;
    while (true) {
        const toolCallQuotaResult = maybeBuildToolCallQuotaResult({
            actionJournal,
            quotaProfile: params.quotaProfile,
            perTurnToolCallLimit: params.perTurnToolCallLimit,
            perTurnToolStepLimit: params.perTurnToolStepLimit,
            currentToolCallsLength: currentToolCalls.length,
            executedToolSteps: executedToolCalls.length,
            lastExecutedCall: executedToolCalls[executedToolCalls.length - 1],
        });
        if (toolCallQuotaResult) {
            return toolCallQuotaResult;
        }

        if (currentToolCalls.length > 0) {
            const roundResult = await executeToolCallRound({
                traceId: params.traceId,
                route: params.route,
                model: params.model,
                workspacePath: params.workspacePath,
                currentMessageId: params.currentMessageId,
                defaultActionTargetMessageId: params.defaultActionTargetMessageId,
                actionJournal,
                quotaProfile: params.quotaProfile,
                perTurnToolCallLimit: params.perTurnToolCallLimit,
                perTurnToolStepLimit: params.perTurnToolStepLimit,
                currentToolCalls,
                executedToolCalls,
                stepId,
            });
            stepId = roundResult.stepId;
            const roundExecutedToolCalls = roundResult.roundExecutedToolCalls;
            if (roundResult.quotaResult) {
                return roundResult.quotaResult;
            }

            if (roundExecutedToolCalls.length > 0) {
                const timeBudgetStopResult = maybeBuildMessageWallClockStopResult({
                    runSource: params.options.runSource,
                    startedAtMs,
                    maxWallClockMs,
                    traceId: params.traceId,
                    provider: "minimax",
                    route: params.route,
                    model: params.model,
                    actionJournal,
                    executedToolCalls,
                    quotaProfile: params.quotaProfile,
                    perTurnToolCallLimit: params.perTurnToolCallLimit,
                    perTurnToolStepLimit: params.perTurnToolStepLimit,
                });
                if (timeBudgetStopResult) {
                    return timeBudgetStopResult;
                }

                const serializedToolResults = serializeExecutedToolResults(roundExecutedToolCalls);
                conversationMessages = [
                    ...conversationMessages,
                    ...buildMiniMaxRoundReplayMessages(currentResponse.contentBlocks, serializedToolResults),
                ];

                currentResponse = await requestMiniMaxToolRound({
                    backendRuntime: params.backendRuntime,
                    baseUrl: params.baseUrl,
                    model: params.model,
                    messages: conversationMessages,
                    system: anthropicContext.system,
                    tools: params.activeToolSchemas,
                    timeoutMs: params.timeoutMs,
                });

                currentToolCalls = currentResponse.toolCalls;
            }
        }
        if (currentToolCalls.length > 0) continue;

        return buildCompletedToolLoopResult({
            traceId: params.traceId,
            provider: "minimax",
            route: params.route,
            model: params.model,
            actionJournal,
            executedToolCalls,
            answer: currentResponse.content || "",
            quotaProfile: params.quotaProfile,
            perTurnToolCallLimit: params.perTurnToolCallLimit,
            perTurnToolStepLimit: params.perTurnToolStepLimit,
            stopReason: currentResponse.stopReason,
        });
    }
}

// ============================================
// 主函数：runAgentToolLoop
// ============================================

export async function runAgentToolLoop(options: AgentToolLoopOptions): Promise<AgentToolLoopResult> {
    // P5.7-R12-T8: 配额策略（冻结口径）
    const QUOTA_PROFILES = {
        conservative: { toolCalls: 99, toolSteps: 297 },
        balanced: { toolCalls: 199, toolSteps: 597 },
        aggressive: { toolCalls: 399, toolSteps: 1197 },
    } as const;

    // 单轮硬上限：只保留极端防护，不作为默认主链阻断
    // 解析配额档位（默认 balanced）
    const quotaProfile = options.quotaProfile ?? "balanced";
    const profileLimits = QUOTA_PROFILES[quotaProfile];

    // 应用覆盖值（如果有）
    let perTurnToolCallLimit = options.perTurnToolCallLimit ?? profileLimits.toolCalls;
    let perTurnToolStepLimit = options.perTurnToolStepLimit ?? profileLimits.toolSteps;

    // 极端硬上限：防止误传超大配置
    perTurnToolCallLimit = Math.min(perTurnToolCallLimit, HARD_CAP_TOOL_CALLS);
    perTurnToolStepLimit = Math.min(perTurnToolStepLimit, HARD_CAP_TOOL_STEPS);

    if (options.runSource === "message") {
        if (options.perTurnToolCallLimit === undefined) {
            perTurnToolCallLimit = Math.min(perTurnToolCallLimit, resolveMessageToolCallLimit());
        }
        if (options.perTurnToolStepLimit === undefined) {
            perTurnToolStepLimit = Math.min(perTurnToolStepLimit, resolveMessageToolStepLimit());
        }
    }

    const modelOverride = normalizeModelOverride(options.model);
    if (!options.backendRuntime && !modelOverride) {
        return await executeWithCapabilityCandidates({
            capabilityId: "brain",
            run: async (candidate) =>
                await runAgentToolLoop({
                    ...options,
                    model: candidate.modelId,
                    backendRuntime: resolveAgentBackendRuntime(candidate.providerId),
                }),
        });
    }

    const backendRuntime = options.backendRuntime || resolveAgentBackendRuntime();
    const baseUrl = normalizeBaseUrl(options.baseUrl || backendRuntime.baseUrl);
    const activeApiKey = resolveRuntimeApiKeySelection(backendRuntime).apiKey;
    const backendDefaultModel = normalizeModelOverride(backendRuntime.model);
    const model = modelOverride
        ?? backendDefaultModel
        ?? (backendRuntime.id === "local-openai"
            ? await resolveLocalToolLoopModelId({
                baseUrl,
                configuredModel: backendRuntime.model,
                apiKey: activeApiKey,
                timeoutMs: backendRuntime.timeoutMs,
                nativeApiEnabled: backendRuntime.nativeApiEnabled,
                modelsListPath: backendRuntime.modelsListPath,
            })
            : undefined);

    if (!model) {
        throw new Error(`Agent backend(${backendRuntime.id}) 未配置模型。请设置 AGENT_MODEL 或对应后端模型变量。`);
    }

    const usedModel = model;
    const timeoutMs = options.timeoutMs || backendRuntime.timeoutMs;
    const root = options.allowRoot || config.workspaceRoot || AIDOCS_ROOT;
    const workspaceRootForTools = options.workspacePath || root;

    if (workspaceRootForTools && !options.tools) {
        const { getToolPolicy } = await import("../config/workspace.js");
        const policy = await getToolPolicy(workspaceRootForTools);

        if (policy.mode === "explicit") {
            const answer = await runAgentChat({
                prompt: options.prompt,
                system: options.system,
                workspace: options.workspacePath,
                model: modelOverride ?? backendDefaultModel ?? model,
                temperature: 0,
                backendRuntime,
                windowMessages: options.windowMessages,
                workstateContext: options.workstateContext,
                summaryContext: options.summaryContext,
                soulContext: options.soulContext,
            });

            return {
                answer,
                actionJournal: [],
                quotaProfile,
                perTurnToolCallLimit,
                perTurnToolStepLimit,
                remainingToolCalls: perTurnToolCallLimit,
                remainingSteps: perTurnToolStepLimit,
                decisionSource: "model",
            };
        }
    }

    const actionJournal: ActionJournalEntry[] = [];
    let stepId = 0;
    const traceId = options.traceId || crypto.randomUUID().slice(0, 8);
    const route = options.route || "tool";
    const startedAtMs = Date.now();
    const maxWallClockMs = options.runSource === "message"
        ? resolveMessageToolLoopMaxMs()
        : undefined;

    const baseSystem = await resolveBaseSystemPrompt(options.system);
    const workspacePath = options.workspacePath || root;
    const toolNames = options.tools ? (options.tools as ToolName[]) : await getToolsForLlm(workspaceRootForTools);
    const conflictMode = await getConflictMode(workspacePath);
    const system = await buildOpenAiExecSystemPrompt({
        baseSystem,
        backendRuntime,
        workspacePath,
        workspaceRootForTools,
        toolNames,
        conflictMode,
    });
    const messages = buildOpenAiConversationMessages({
        system,
        workstateContext: options.workstateContext,
        summaryContext: options.summaryContext,
        windowMessages: options.windowMessages,
        prompt: options.prompt,
    });

    const preferredToolChoice: ToolChoice | undefined = undefined;

    const activeToolNames = toolNames;

    // P5.7-R8c: 使用 manifest 的 toOpenAiToolSchemas 生成完整说明书
    const activeToolSchemas = await toOpenAiToolSchemasForWorkspace(activeToolNames, workspaceRootForTools);
    const activeAnthropicToolSchemas = await toAnthropicToolSchemasForWorkspace(activeToolNames, workspaceRootForTools);

    if (backendRuntime.id === "minimax") {
        return await runMiniMaxAnthropicToolLoop({
            options,
            backendRuntime,
            baseUrl,
            model: usedModel,
            timeoutMs,
            root,
            route,
            traceId,
            perTurnToolCallLimit,
            perTurnToolStepLimit,
            quotaProfile,
            baseMessages: messages,
            activeToolSchemas: activeAnthropicToolSchemas,
            workspacePath,
            currentMessageId: options.currentMessageId,
            defaultActionTargetMessageId: options.defaultActionTargetMessageId,
        });
    }

    // 第一次请求
    const firstRound = await requestOpenAiToolRound({
        backendRuntime,
        baseUrl,
        chatCompletionsPath: backendRuntime.chatCompletionsPath,
        model: usedModel,
        messages,
        tools: activeToolSchemas,
        toolChoice: preferredToolChoice,
        timeoutMs,
    });

    const executedToolCalls: ExecutedToolCall[] = [];
    let currentAssistantRole = firstRound.assistantRole;
    let currentAssistantContent = firstRound.assistantContent;
    let currentToolCalls = firstRound.toolCalls;
    let currentFinishReason = firstRound.finishReason;
    let conversationMessages = [...messages];
    while (true) {
        // P5.7-R12-T8: 单轮工具调用数检查
        const toolCallQuotaResult = maybeBuildToolCallQuotaResult({
            actionJournal,
            quotaProfile,
            perTurnToolCallLimit,
            perTurnToolStepLimit,
            currentToolCallsLength: currentToolCalls.length,
            executedToolSteps: executedToolCalls.length,
            lastExecutedCall: executedToolCalls[executedToolCalls.length - 1],
        });
        if (toolCallQuotaResult) {
            return toolCallQuotaResult;
        }

        if (currentToolCalls.length > 0) {
            const roundResult = await executeToolCallRound({
                traceId,
                route,
                model: usedModel,
                workspacePath,
                currentMessageId: options.currentMessageId,
                defaultActionTargetMessageId: options.defaultActionTargetMessageId,
                actionJournal,
                quotaProfile,
                perTurnToolCallLimit,
                perTurnToolStepLimit,
                currentToolCalls,
                executedToolCalls,
                stepId,
            });
            stepId = roundResult.stepId;
            const roundExecutedToolCalls = roundResult.roundExecutedToolCalls;
            if (roundResult.quotaResult) {
                return roundResult.quotaResult;
            }

            if (roundExecutedToolCalls.length > 0) {
                const timeBudgetStopResult = maybeBuildMessageWallClockStopResult({
                    runSource: options.runSource,
                    startedAtMs,
                    maxWallClockMs,
                    traceId,
                    provider: backendRuntime.id,
                    route,
                    model: usedModel,
                    actionJournal,
                    executedToolCalls,
                    quotaProfile,
                    perTurnToolCallLimit,
                    perTurnToolStepLimit,
                });
                if (timeBudgetStopResult) {
                    return timeBudgetStopResult;
                }

                const serializedToolResults = serializeExecutedToolResults(roundExecutedToolCalls);
                conversationMessages = [
                    ...conversationMessages,
                    ...buildOpenAiRoundReplayMessages({
                        assistantRole: currentAssistantRole,
                        assistantContent: currentAssistantContent,
                        toolCalls: currentToolCalls,
                        serializedToolResults,
                    }),
                ];

                const nextRound = await requestOpenAiToolRound({
                    backendRuntime,
                    baseUrl,
                    chatCompletionsPath: backendRuntime.chatCompletionsPath,
                    model: usedModel,
                    messages: conversationMessages,
                    tools: activeToolSchemas,
                    toolChoice: preferredToolChoice,
                    timeoutMs,
                });

                currentAssistantRole = nextRound.assistantRole;
                currentAssistantContent = nextRound.assistantContent;
                currentToolCalls = nextRound.toolCalls;
                currentFinishReason = nextRound.finishReason;
            }
        }

        if (currentToolCalls.length > 0) continue;

        return buildCompletedToolLoopResult({
            traceId,
            provider: backendRuntime.id,
            route,
            model: usedModel,
            actionJournal,
            executedToolCalls,
            answer: currentAssistantContent ?? "",
            quotaProfile,
            perTurnToolCallLimit,
            perTurnToolStepLimit,
            finishReason: currentFinishReason,
        });
    }
}

// ============================================
// 兼容别名
// ============================================

/**
 * @deprecated 请使用 runAgentToolLoop
 */
export const runLmStudioToolLoop = runAgentToolLoop;

export const __test = process.env.NODE_ENV === "test"
    ? {
        buildWorkspacePathHint,
    }
    : undefined;
